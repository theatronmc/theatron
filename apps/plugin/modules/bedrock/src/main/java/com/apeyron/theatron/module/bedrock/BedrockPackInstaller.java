package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

/**
 * Puts a server's Bedrock Pack in service (ADR-0152 §3): the {@code .mcpack} into this module's data
 * folder, its mappings into Geyser's {@code custom_mappings/theatron.json}. Both verify against the
 * signed manifest before either replaces the previous pair, so a failed download keeps the old pack
 * in service. Every other file in {@code custom_mappings} is the operator's: read to report a claim
 * on one of our looks, never written. File I/O only, off the main thread.
 */
final class BedrockPackInstaller {
    static final String MAPPINGS = "theatron.json";
    private static final String PACK_SUFFIX = ".mcpack";

    /** Fetches {@code source} into a new file, refusing more than {@code maxBytes}. */
    @FunctionalInterface
    interface Fetch {
        void to(URI source, long maxBytes, Path target) throws IOException;
    }

    /** A verified pack in this module's data folder, named by its SHA-256. */
    record Pack(Path file, String sha256) {}

    /**
     * @param pack            the pack of this manifest, now in service; null when it did not verify
     * @param mappingsChanged {@code theatron.json} was written: a running Geyser reads it at its next start
     * @param problems        {@code customItems.problems}
     */
    record Outcome(Pack pack, boolean mappingsChanged, List<String> problems) {}

    /** The artifact did not match the signed manifest. */
    private static final class Refused extends Exception {
        Refused(String message) {
            super(message);
        }
    }

    private final Path packs;
    private final Fetch fetch;

    BedrockPackInstaller(Path packs, Fetch fetch) {
        this.packs = packs;
        this.fetch = fetch;
    }

    private static Path mappingsFile(Path geyserFolder) {
        return geyserFolder.resolve("custom_mappings").resolve(MAPPINGS);
    }

    /**
     * @param keep SHA-256s of packs still offered or still downloading (the pack in service, the one
     *             current at server start); every other pack this module stored is deleted
     */
    Outcome install(RuntimeBedrockPackManifest manifest, Path geyserFolder, Set<String> keep) {
        List<String> problems = new ArrayList<>();
        Pack pack = null;
        boolean mappingsChanged = false;
        Path mappingsFile = mappingsFile(geyserFolder);
        Path packFile = packs.resolve(manifest.sha256() + PACK_SUFFIX);
        Path packPart = packs.resolve(manifest.sha256() + PACK_SUFFIX + ".part");
        Path mappingsPart = packs.resolve(manifest.mappingsSha256() + ".json.part");
        try {
            Files.createDirectories(packs);
            boolean packStored = matches(packFile, manifest.sizeBytes(), manifest.sha256());
            if (!packStored) download("The Bedrock Pack", manifest.uri(), manifest.sizeBytes(), manifest.sha256(), packPart);
            boolean mappingsCurrent = matches(mappingsFile, manifest.mappingsSizeBytes(), manifest.mappingsSha256());
            if (!mappingsCurrent) {
                download("The Bedrock item mappings", manifest.mappingsUri(), manifest.mappingsSizeBytes(),
                    manifest.mappingsSha256(), mappingsPart);
            }
            if (!packStored) Files.move(packPart, packFile, StandardCopyOption.REPLACE_EXISTING);
            if (!mappingsCurrent) {
                Files.createDirectories(mappingsFile.getParent());
                ProviderConfigs.write(mappingsFile, Files.readAllBytes(mappingsPart));
                mappingsChanged = true;
            }
            pack = new Pack(packFile, manifest.sha256());
            Set<String> kept = new HashSet<>(keep);
            kept.add(pack.sha256());
            prune(kept);
        } catch (Refused refused) {
            problems.add(refused.getMessage());
        } catch (IOException failure) {
            problems.add("The Bedrock Pack could not be installed (" + failure.getMessage()
                + "); the previous pack stays in service.");
        } finally {
            deleteQuietly(packPart);
            deleteQuietly(mappingsPart);
        }
        problems.addAll(geyserProblems(geyserFolder));
        return new Outcome(pack, mappingsChanged, List.copyOf(problems));
    }

    /** Bedrock Support is off: Theatron's own mappings go; nothing else in the folder is touched. */
    static boolean removeMappings(Path geyserFolder) throws IOException {
        return Files.deleteIfExists(mappingsFile(geyserFolder));
    }

    /**
     * What in the operator's Geyser keeps our Custom Items from Bedrock players: custom content
     * turned off, or another mappings file claiming a carrier and model of ours. Reported, never
     * resolved (ADR-0147 §7, ADR-0152 §3).
     */
    private static List<String> geyserProblems(Path geyserFolder) {
        List<String> problems = new ArrayList<>();
        try {
            if (Boolean.FALSE.equals(ProviderConfigs.geyserCustomContent(geyserFolder.resolve("config.yml")))) {
                problems.add("Geyser gameplay.enable-custom-content is false: Bedrock players see Custom Items "
                    + "as their base item.");
            }
        } catch (IOException unreadable) {
            problems.add("Geyser's config.yml could not be read: " + unreadable.getMessage());
        }
        Path ours = mappingsFile(geyserFolder);
        Set<Claim> claimed = claims(ours);
        if (claimed.isEmpty()) return problems;
        try (Stream<Path> files = Files.list(ours.getParent())) {
            for (Path other : files.sorted().toList()) {
                String name = other.getFileName().toString();
                if (name.equals(MAPPINGS) || !name.endsWith(".json") || !Files.isRegularFile(other)) continue;
                List<Claim> overlap = claims(other).stream().filter(claimed::contains).sorted().toList();
                if (overlap.isEmpty()) continue;
                Claim first = overlap.getFirst();
                problems.add("Geyser custom_mappings/" + name + " also maps " + first.model() + " on " + first.carrier()
                    + (overlap.size() > 1 ? " and " + (overlap.size() - 1) + " more of ours" : "")
                    + "; Theatron's mapping is left as it is.");
            }
        } catch (IOException unreadable) {
            problems.add("Geyser's custom_mappings folder could not be read: " + unreadable.getMessage());
        }
        return problems;
    }

    /** One Geyser v2 definition's key: the Java carrier and its {@code item_model}. */
    private record Claim(String carrier, String model) implements Comparable<Claim> {
        @Override
        public int compareTo(Claim other) {
            int carriers = carrier.compareTo(other.carrier);
            return carriers != 0 ? carriers : model.compareTo(other.model);
        }
    }

    /** Every carrier + model a v2 mappings file defines; an unreadable file claims nothing. */
    private static Set<Claim> claims(Path file) {
        Set<Claim> claims = new LinkedHashSet<>();
        try {
            if (!Files.isRegularFile(file)) return claims;
            JsonElement root = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            if (!root.isJsonObject() || !(root.getAsJsonObject().get("items") instanceof JsonObject items)) return claims;
            items.entrySet().forEach(carrier -> collect(namespaced(carrier.getKey()), carrier.getValue(), null, claims));
        } catch (IOException | RuntimeException unreadable) {
            return Set.of();
        }
        return claims;
    }

    /** A group's model is inherited by its definitions; legacy definitions key on custom model data. */
    private static void collect(String carrier, JsonElement definitions, String inherited, Set<Claim> claims) {
        if (definitions == null || !definitions.isJsonArray()) return;
        for (JsonElement element : definitions.getAsJsonArray()) {
            if (!(element instanceof JsonObject definition)) continue;
            String model = string(definition, "model");
            model = model == null ? inherited : namespaced(model);
            String type = string(definition, "type");
            if ("group".equals(type)) collect(carrier, definition.get("definitions"), model, claims);
            else if (!"legacy".equals(type) && model != null) claims.add(new Claim(carrier, model));
        }
    }

    private static String string(JsonObject json, String field) {
        JsonElement value = json.get(field);
        return value != null && value.isJsonPrimitive() ? value.getAsString() : null;
    }

    private static String namespaced(String key) {
        return key.contains(":") ? key : "minecraft:" + key;
    }

    private void download(String label, URI source, long size, String sha256, Path part) throws IOException, Refused {
        Files.deleteIfExists(part);
        try {
            fetch.to(source, size, part);
        } catch (IOException failure) {
            throw new Refused(label + " could not be downloaded (" + failure.getMessage()
                + "); the previous pack stays in service.");
        }
        if (!matches(part, size, sha256)) {
            throw new Refused(label + " does not match its signed SHA-256; the previous pack stays in service.");
        }
    }

    private void prune(Set<String> keep) throws IOException {
        try (Stream<Path> files = Files.list(packs)) {
            for (Path file : files.toList()) {
                String name = file.getFileName().toString();
                if (name.endsWith(PACK_SUFFIX) && !keep.contains(name.substring(0, name.length() - PACK_SUFFIX.length()))) {
                    Files.deleteIfExists(file);
                }
            }
        }
    }

    private static boolean matches(Path file, long size, String sha256) throws IOException {
        return Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Files.size(file) == size
            && sha256.equals(sha256Of(file));
    }

    private static String sha256Of(Path file) throws IOException {
        try (InputStream input = Files.newInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            for (int read; (read = input.read(buffer)) >= 0; ) digest.update(buffer, 0, read);
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static void deleteQuietly(Path file) {
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) {
            // A stale .part is overwritten by the next attempt.
        }
    }
}
