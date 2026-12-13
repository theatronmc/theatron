package com.apeyron.theatron.plugin.provider;

import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.BuildIdentity;
import com.apeyron.theatron.plugin.link.Frames;
import org.bukkit.configuration.file.YamlConfiguration;

import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.jar.JarFile;
import java.util.stream.Stream;

/**
 * Resolves certified plan intent against bounded Paper observations and adapter-owned probes.
 * Descriptor I/O and hashing are deliberately contained here so callers can run this resolver on
 * their I/O executor after taking the small Paper metadata snapshot on the main thread.
 */
public final class ProviderResolver {
    private static final int MAX_STAGED_DIRECTORY_ENTRIES = 256;
    // Citizens' shipped descriptor is currently ~94 KiB because it declares a large command tree.
    // Keep the read bounded without rejecting certified providers with legitimate metadata.
    private static final int MAX_DESCRIPTOR_BYTES = 256 * 1024;

    private final Path pluginsDirectory;
    private final Path updateDirectory;
    private final PaperRemaps remaps;

    public ProviderResolver(Path pluginsDirectory, Path updateDirectory) {
        this(pluginsDirectory, updateDirectory, PaperRemaps.forTarget(BuildIdentity.target()));
    }

    ProviderResolver(Path pluginsDirectory, Path updateDirectory, PaperRemaps remaps) {
        this.pluginsDirectory = pluginsDirectory.toAbsolutePath().normalize();
        this.updateDirectory = updateDirectory.toAbsolutePath().normalize();
        this.remaps = remaps;
    }

    public ProviderResolution resolve(
        ProviderRequirement requirement,
        Frames.Dependency recommendation,
        List<ProviderRuntimeCandidate> observed,
        Set<String> managedProviderNames,
        String affectedModule,
        Instant probedAt
    ) throws Exception {
        validateRecommendation(requirement, recommendation);
        List<ProviderRuntimeCandidate> declared = deduplicate(observed).stream()
            .filter(candidate -> matches(requirement, candidate.name(), candidate.aliases()))
            .toList();
        List<ProviderRuntimeCandidate> enabled = declared.stream()
            .filter(ProviderRuntimeCandidate::enabled)
            .toList();

        if (enabled.size() > 1) {
            String identities = enabled.stream()
                .map(ProviderRuntimeCandidate::name)
                .distinct()
                .sorted(String.CASE_INSENSITIVE_ORDER)
                .collect(java.util.stream.Collectors.joining(", "));
            return resolution(requirement, recommendation, enabled.getFirst(), affectedModule,
                probedAt, ProviderResolution.State.INCOMPATIBLE, null,
                "Multiple enabled candidates satisfy this provider capability. Detected: "
                    + identities + "; keep only one.", false);
        }
        if (enabled.isEmpty() && !declared.isEmpty()) {
            ProviderRuntimeCandidate disabled = declared.getFirst();
            return resolution(requirement, recommendation, disabled, affectedModule, probedAt,
                ProviderResolution.State.INCOMPATIBLE, null,
                "The detected provider is disabled in Paper.", false);
        }

        List<DescriptorJar> descriptorJars;
        try {
            descriptorJars = inspectDeclaredJars(requirement, declared);
        } catch (ProviderInspectionException inspection) {
            return new ProviderResolution(
                requirement.capability(), ProviderResolution.State.INCOMPATIBLE, null, null, null,
                probedAt, recommendation.name(), recommendation.version(), affectedModule,
                bounded(inspection.getMessage()),
                managedProviderNames.contains(recommendation.name()), null);
        }
        if (enabled.isEmpty()) {
            if (!descriptorJars.isEmpty()) {
                DescriptorJar staged = descriptorJars.getFirst();
                return new ProviderResolution(
                    requirement.capability(),
                    ProviderResolution.State.INCOMPATIBLE,
                    staged.name(),
                    staged.version(),
                    null,
                    probedAt,
                    recommendation.name(),
                    recommendation.version(),
                    affectedModule,
                    bounded("A matching provider jar exists but is not an enabled Paper plugin; remove the staged conflict or restart."),
                    managedProviderNames.contains(recommendation.name()),
                    null);
            }
            return new ProviderResolution(
                requirement.capability(), ProviderResolution.State.MISSING, null, null, null,
                probedAt, recommendation.name(), recommendation.version(), affectedModule,
                "No enabled provider candidate was detected; Theatron may install the recommended build.",
                false, null);
        }

        ProviderRuntimeCandidate candidate = enabled.getFirst();
        boolean managed = managedProviderNames.contains(recommendation.name());
        List<DescriptorJar> matchingJars = descriptorJars.stream()
            .filter(jar -> sameIdentity(candidate, jar))
            .filter(jar -> !(managed
                && jar.path().getParent().equals(updateDirectory)
                && jar.path().getFileName().toString().equals(managedFileName(recommendation.name()))))
            .toList();
        if (matchingJars.size() != 1) {
            String reason = matchingJars.isEmpty()
                ? "The enabled provider could not be correlated to one readable plugin descriptor."
                : "Multiple provider jars correlate to the enabled plugin; remove the staged conflict.";
            return resolution(requirement, recommendation, candidate, affectedModule, probedAt,
                ProviderResolution.State.INCOMPATIBLE, null, reason,
                managed);
        }

        DescriptorJar selectedJar = matchingJars.getFirst();
        String digest = sha256(selectedJar.path());
        Path runtime = candidate.sourceJar();
        if (PaperRemaps.inCache(pluginsDirectory, runtime)
            && !remaps.verifies(pluginsDirectory, runtime, selectedJar.path(), digest, recommendation.sha256())) {
            return resolution(requirement, recommendation, candidate, affectedModule, probedAt,
                ProviderResolution.State.INCOMPATIBLE, null,
                "The installed provider and Paper's remapped runtime do not match a verified pair.", managed);
        }
        if (!candidate.probe().usable()) {
            return resolution(requirement, recommendation, candidate, affectedModule, probedAt,
                ProviderResolution.State.INCOMPATIBLE, digest,
                "Provider probe failed: " + candidate.probe().reason(), managed);
        }
        ProviderResolution.State state = digest.equalsIgnoreCase(recommendation.sha256())
            ? ProviderResolution.State.CERTIFIED
            : ProviderResolution.State.UNVERIFIED;
        String reason = state == ProviderResolution.State.UNVERIFIED
            ? "Basic checks passed, but these bytes are not the certified build. Reproduce problems with the recommended version."
            : null;
        return resolution(requirement, recommendation, candidate, affectedModule, probedAt,
            state, digest, reason, managed);
    }

    /** Bounded physical conflict check used before Runtime Modules become visible. */
    public java.util.Optional<String> physicalConflictReason(ProviderRequirement requirement) {
        try {
            List<DescriptorJar> jars = inspectDeclaredJars(requirement, List.of());
            if (jars.size() <= 1) return java.util.Optional.empty();
            String names = jars.stream().map(DescriptorJar::name).distinct()
                .sorted(String.CASE_INSENSITIVE_ORDER)
                .collect(java.util.stream.Collectors.joining(", "));
            return java.util.Optional.of(
                "Multiple provider jars satisfy this capability: " + names + ". Keep only one.");
        } catch (ProviderInspectionException failure) {
            return java.util.Optional.of(bounded(failure.getMessage()));
        } catch (Exception failure) {
            return java.util.Optional.of(
                "A declared provider jar is unreadable or has malformed plugin metadata.");
        }
    }

    private ProviderResolution resolution(
        ProviderRequirement requirement,
        Frames.Dependency recommendation,
        ProviderRuntimeCandidate candidate,
        String affectedModule,
        Instant probedAt,
        ProviderResolution.State state,
        String digest,
        String reason,
        boolean managed
    ) {
        return new ProviderResolution(
            requirement.capability(), state, candidate.name(), candidate.version(),
            digest == null ? null : digest.substring(0, 12), probedAt,
            recommendation.name(), recommendation.version(), affectedModule, bounded(reason), managed,
            state == ProviderResolution.State.CERTIFIED || state == ProviderResolution.State.UNVERIFIED
                ? candidate.classLoader() : null);
    }

    private List<DescriptorJar> inspectDeclaredJars(
        ProviderRequirement requirement,
        List<ProviderRuntimeCandidate> observed
    ) throws Exception {
        var paths = new java.util.TreeSet<Path>(java.util.Comparator.comparing(Path::toString));
        collectStagedJarPaths(pluginsDirectory, paths);
        collectStagedJarPaths(updateDirectory, paths);
        for (ProviderRuntimeCandidate candidate : observed) {
            Path source = candidate.sourceJar();
            if (source != null
                && source.startsWith(pluginsDirectory)
                && !PaperRemaps.inCache(pluginsDirectory, source)
                && Files.isRegularFile(source)) {
                paths.add(source);
            }
        }
        List<DescriptorJar> found = new ArrayList<>();
        for (Path path : paths) inspectPath(path, requirement, found);
        return found.stream().sorted(java.util.Comparator.comparing(jar -> jar.path().toString())).toList();
    }

    private void collectStagedJarPaths(Path directory, Set<Path> paths) throws Exception {
        if (!Files.isDirectory(directory)) return;
        try (Stream<Path> listed = Files.list(directory)) {
            collectStagedJarPaths(listed, paths);
        }
    }

    static void collectStagedJarPaths(Stream<Path> listed, Set<Path> paths)
        throws ProviderInspectionException {
        // Snapshot raw names first. Filtering with Files.isRegularFile before the bound would let
        // an operator-controlled directory force unbounded enumeration and symlink stat work.
        List<Path> entries = listed.limit(MAX_STAGED_DIRECTORY_ENTRIES + 1L).toList();
        if (entries.size() > MAX_STAGED_DIRECTORY_ENTRIES) {
            throw new ProviderInspectionException(
                "The staged provider directory inspection limit was exceeded; reduce the number of top-level entries before provisioning.");
        }
        List<Path> candidates = entries.stream()
            .filter(Files::isRegularFile)
            .filter(candidate -> candidate.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".jar"))
            .sorted(java.util.Comparator.comparing(
                (Path candidate) -> candidate.getFileName().toString().toLowerCase(Locale.ROOT))
                .thenComparing(candidate -> candidate.getFileName().toString())
                .thenComparing(Path::toString))
            .map(Path::toAbsolutePath)
            .map(Path::normalize)
            .toList();
        paths.addAll(candidates);
    }

    private static void inspectPath(
        Path path,
        ProviderRequirement requirement,
        List<DescriptorJar> found
    ) throws ProviderInspectionException {
        DescriptorJar descriptor = descriptor(path);
        if (descriptor != null && matches(requirement, descriptor.name(), descriptor.aliases())) {
            found.add(descriptor);
        } else if (descriptor == null && looksLikeDeclaredFilename(requirement, path)) {
            throw new ProviderInspectionException(
                "A declared provider jar is unreadable or has malformed plugin metadata.");
        }
    }

    private static DescriptorJar descriptor(Path path) throws ProviderInspectionException {
        try (JarFile jar = new JarFile(path.toFile())) {
            var entry = jar.getJarEntry("paper-plugin.yml");
            if (entry == null) entry = jar.getJarEntry("plugin.yml");
            if (entry == null) return null;
            byte[] descriptorBytes;
            try (var input = jar.getInputStream(entry)) {
                descriptorBytes = input.readNBytes(MAX_DESCRIPTOR_BYTES + 1);
            }
            if (descriptorBytes.length > MAX_DESCRIPTOR_BYTES) {
                throw new ProviderInspectionException(
                    "A plugin descriptor exceeds the 262144-byte inspection limit; remove or replace the ambiguous staged jar.");
            }
            try (Reader reader = new InputStreamReader(
                new ByteArrayInputStream(descriptorBytes), StandardCharsets.UTF_8)) {
                YamlConfiguration yaml = YamlConfiguration.loadConfiguration(reader);
                String name = yaml.getString("name");
                if (name == null || name.isBlank()) return null;
                return new DescriptorJar(path, name, yaml.getString("version", "unknown"),
                    List.copyOf(yaml.getStringList("provides")));
            }
        } catch (ProviderInspectionException inspection) {
            throw inspection;
        } catch (Exception unreadable) {
            return null;
        }
    }

    private static boolean sameIdentity(ProviderRuntimeCandidate candidate, DescriptorJar jar) {
        Set<String> runtime = identities(candidate.name(), candidate.aliases());
        Set<String> descriptor = identities(jar.name(), jar.aliases());
        return runtime.stream().anyMatch(descriptor::contains);
    }

    private static boolean matches(ProviderRequirement requirement, String name, List<String> aliases) {
        Set<String> accepted = requirement.candidates().stream()
            .map(ProviderResolver::canonical)
            .collect(java.util.stream.Collectors.toSet());
        return identities(name, aliases).stream().anyMatch(accepted::contains);
    }

    private static Set<String> identities(String name, List<String> aliases) {
        var identities = new java.util.HashSet<String>();
        identities.add(canonical(name));
        aliases.stream().map(ProviderResolver::canonical).forEach(identities::add);
        return identities;
    }

    private static String canonical(String value) {
        return value.toLowerCase(Locale.ROOT);
    }

    private static String managedFileName(String name) {
        String slug = canonical(name).replaceAll("[^a-z0-9.-]", "-");
        if (slug.equals("citizens")) slug = "npc";
        return "theatron-provider-" + slug + ".jar";
    }

    private static boolean looksLikeDeclaredFilename(ProviderRequirement requirement, Path path) {
        String file = path.getFileName().toString().toLowerCase(Locale.ROOT);
        if (requirement.candidates().stream()
            .map(ProviderResolver::managedFileName)
            .map(value -> value.toLowerCase(Locale.ROOT))
            .anyMatch(file::equals)) return true;
        String stem = file.substring(0, file.length() - ".jar".length());
        for (String candidate : requirement.candidates()) {
            String identity = canonical(candidate);
            if (stem.equals(identity) || stem.startsWith(identity + "-")
                || stem.startsWith(identity + "_") || stem.startsWith(identity + ".")
                || stem.startsWith(identity + " ")) return true;
        }
        return false;
    }

    private static List<ProviderRuntimeCandidate> deduplicate(List<ProviderRuntimeCandidate> observed) {
        var instances = new LinkedHashMap<String, ProviderRuntimeCandidate>();
        for (ProviderRuntimeCandidate candidate : observed) instances.putIfAbsent(candidate.instanceId(), candidate);
        return List.copyOf(instances.values());
    }

    private static void validateRecommendation(
        ProviderRequirement requirement,
        Frames.Dependency recommendation
    ) {
        if (!recommendation.name().equalsIgnoreCase(requirement.recommended())
            || !recommendation.providesCapabilities().contains(requirement.capability())) {
            throw new IllegalArgumentException("Certified recommendation does not satisfy the provider requirement");
        }
    }

    private static String bounded(String reason) {
        if (reason == null) return null;
        return reason.substring(0, Math.min(reason.length(), 500));
    }

    public static String sha256(Path file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (var input = Files.newInputStream(file)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) >= 0) digest.update(buffer, 0, read);
        }
        return java.util.HexFormat.of().formatHex(digest.digest());
    }

    private record DescriptorJar(Path path, String name, String version, List<String> aliases) {}
    static final class ProviderInspectionException extends Exception {
        private ProviderInspectionException(String message) { super(message); }
    }
}
