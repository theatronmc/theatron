package com.apeyron.theatron.plugin.provider;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.link.Frames;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ProviderResolverTest {
    private static final String CAPABILITY = "luckperms.api.v5";
    private static final ProviderRequirement REQUIREMENT =
        new ProviderRequirement(CAPABILITY, List.of("LuckPerms"), "LuckPerms");
    private static final Instant PROBED_AT = Instant.parse("2026-09-02T12:00:00Z");

    @Test
    void rawStagedEnumerationStopsBeforeFilteringOrFilesystemInspection() throws Exception {
        Path plugins = Files.createTempDirectory("provider-enumeration-bound");
        List<Path> entries = new java.util.ArrayList<>();
        for (int index = 0; index < 1_000; index++) {
            entries.add(plugins.resolve("%04d-not-a-jar.txt".formatted(index)));
        }
        AtomicInteger visited = new AtomicInteger();
        Set<Path> found = new LinkedHashSet<>();

        ProviderResolver.ProviderInspectionException failure;
        try (var listed = entries.stream().peek(ignored -> visited.incrementAndGet())) {
            failure = org.junit.jupiter.api.Assertions.assertThrows(
                ProviderResolver.ProviderInspectionException.class,
                () -> ProviderResolver.collectStagedJarPaths(listed, found));
        }

        assertTrue(failure.getMessage().contains("inspection limit"));
        assertEquals(257, visited.get());
        assertTrue(found.isEmpty());
    }

    @Test
    void boundedRawSnapshotFiltersAndSortsJarFilesDeterministically() throws Exception {
        Path plugins = Files.createTempDirectory("provider-enumeration-order");
        Path zeta = Files.createFile(plugins.resolve("zeta.jar"));
        Path ignored = Files.createFile(plugins.resolve("ignored.txt"));
        Path directoryNamedJar = Files.createDirectory(plugins.resolve("directory.jar"));
        Path alpha = Files.createFile(plugins.resolve("alpha.jar"));
        Set<Path> found = new LinkedHashSet<>();

        ProviderResolver.collectStagedJarPaths(
            Stream.of(zeta, ignored, directoryNamedJar, alpha), found);

        assertEquals(List.of(
            alpha.toAbsolutePath().normalize(), zeta.toAbsolutePath().normalize()),
            List.copyOf(found));
    }

    @Test
    void renamedExactJarWithPassingProbeIsCertifiedAndSelectsItsRuntimeClassloader() throws Exception {
        Path plugins = Files.createTempDirectory("provider-certified");
        Path jar = providerJar(plugins.resolve("operator-renamed.jar"), "LuckPerms", "5.5.53", List.of());
        ClassLoader selectedLoader = new URLClassLoader(new java.net.URL[0]);

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation(ProviderResolver.sha256(jar)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.5.53", true,
                selectedLoader, ProviderProbeResult.passed(), jar)),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.CERTIFIED, resolution.state());
        assertSame(selectedLoader, resolution.selectedClassLoader());
        assertEquals("LuckPerms", resolution.selectedPlugin());
        assertEquals(ProviderResolver.sha256(jar).substring(0, 12), resolution.fingerprint());
        assertFalse(resolution.shouldProvision());
    }

    @Test
    void unrelatedMalformedJarsAreOutsideBoundedProviderInspection() throws Exception {
        Path plugins = Files.createTempDirectory("provider-bounded-inspection");
        for (int index = 0; index < 100; index++) {
            Files.writeString(plugins.resolve("unrelated-" + index + ".jar"), "not a jar");
        }

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)), List.of(), Set.of(),
            "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.MISSING, resolution.state());
        assertTrue(resolution.shouldProvision());
    }

    @Test
    void renamedStagedProviderDescriptorConflictsWithTheEnabledImplementation() throws Exception {
        Path plugins = Files.createTempDirectory("provider-renamed-staged-conflict");
        Path active = providerJar(plugins.resolve("LuckPerms.jar"), "LuckPerms", "5.5.53", List.of());
        providerJar(plugins.resolve("future-release.jar"), "LuckPerms", "5.6.1", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation(ProviderResolver.sha256(active)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.5.53", true,
                getClass().getClassLoader(), ProviderProbeResult.passed(), active)),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertFalse(resolution.shouldProvision());
        assertTrue(resolution.reason().contains("Multiple provider jars"));
    }

    @Test
    void renamedStagedProviderDescriptorPreventsAnUnsafeDownloadWhenNothingIsEnabled() throws Exception {
        Path plugins = Files.createTempDirectory("provider-renamed-staged-only");
        providerJar(plugins.resolve("future-release.jar"), "LuckPerms", "5.6.1", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)), List.of(), Set.of(),
            "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertEquals("LuckPerms", resolution.selectedPlugin());
        assertEquals("5.6.1", resolution.reportedVersion());
        assertFalse(resolution.shouldProvision());
    }

    @Test
    void stagedJarInspectionOverflowFailsClosedBeforeAHiddenProviderCanBeDownloadedBeside()
        throws Exception {
        Path plugins = Files.createTempDirectory("provider-staged-overflow");
        for (int index = 0; index < 256; index++) {
            providerJar(
                plugins.resolve("%03d-unrelated.jar".formatted(index)),
                "Unrelated%03d".formatted(index), "1.0.0", List.of());
        }
        providerJar(plugins.resolve("zzz-operator-provider.jar"), "LuckPerms", "5.6.1", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)), List.of(), Set.of(),
            "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertFalse(resolution.shouldProvision());
        assertTrue(resolution.reason().contains("inspection limit"));
    }

    @Test
    void oversizedProviderDescriptorFailsClosedWithoutReadingUnboundedYaml() throws Exception {
        Path plugins = Files.createTempDirectory("provider-oversized-descriptor");
        String descriptor = "name: LuckPerms\nversion: 5.6.1\nmain: test.Provider\n"
            + "#".repeat(300_000);
        descriptorJar(plugins.resolve("operator-renamed.jar"), descriptor);

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)), List.of(), Set.of(),
            "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertFalse(resolution.shouldProvision());
        assertTrue(resolution.reason().contains("descriptor exceeds"));
        assertTrue(resolution.reason().length() <= 500);
    }

    @Test
    void largeLegitimateProviderDescriptorWithinTheBoundRemainsUsable() throws Exception {
        Path plugins = Files.createTempDirectory("provider-large-legitimate-descriptor");
        String descriptor = "name: LuckPerms\nversion: 5.6.1\nmain: test.Provider\n"
            + "#".repeat(100_000);
        Path jar = descriptorJar(plugins.resolve("operator-renamed.jar"), descriptor);

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.6.1", true,
                getClass().getClassLoader(), ProviderProbeResult.passed(), jar)),
            Set.of(), "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, resolution.state());
        assertFalse(resolution.shouldProvision());
    }

    @Test
    void nonFileRuntimeSourceIsRejectedDuringOffThreadDescriptorInspection() throws Exception {
        Path plugins = Files.createTempDirectory("provider-non-file-source");
        Path sourceDirectory = plugins.resolve("LuckPerms.jar");
        Files.createDirectories(sourceDirectory);

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("c".repeat(64)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.5.53", true,
                getClass().getClassLoader(), ProviderProbeResult.passed(), sourceDirectory)),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertTrue(resolution.reason().contains("could not be correlated"));
        assertFalse(resolution.reason().contains("unreadable"));
    }

    @Test
    void managedProviderWithFailedProbeNeverFallsBackToDownloadInTheSameBoot() throws Exception {
        Path plugins = Files.createTempDirectory("provider-no-same-boot-fallback");
        Path jar = providerJar(
            plugins.resolve("theatron-provider-luckperms.jar"), "LuckPerms", "5.4.151", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("d".repeat(64)),
            List.of(candidate("managed", "LuckPerms", List.of(), "5.4.151", true,
                getClass().getClassLoader(), ProviderProbeResult.failed("service unavailable"), jar)),
            Set.of("LuckPerms"), "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertFalse(resolution.shouldProvision());
        assertTrue(Files.exists(jar));
    }

    @Test
    void passingOperatorBytesAreUnverifiedAndSuppressTheRecommendedDownload() throws Exception {
        Path plugins = Files.createTempDirectory("provider-unverified");
        Path jar = providerJar(plugins.resolve("permissions-provider.jar"), "LuckPerms", "5.6.1", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("a".repeat(64)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.6.1", true,
                getClass().getClassLoader(), ProviderProbeResult.passed(), jar)),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, resolution.state());
        assertFalse(resolution.managed());
        assertFalse(resolution.shouldProvision());
        assertTrue(resolution.reason().contains("not the certified build"));
    }

    @Test
    void managedOlderBytesRemainUsableWhileTheExactRecommendationIsStaged() throws Exception {
        Path plugins = Files.createTempDirectory("provider-managed-update");
        providerJar(plugins.resolve("theatron-provider-luckperms.jar"), "LuckPerms", "5.4.151", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("a".repeat(64)),
            List.of(candidate("managed", "LuckPerms", List.of(), "5.4.151", true,
                getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of("LuckPerms"), "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, resolution.state());
        assertTrue(resolution.managed());
        assertTrue(resolution.shouldProvision());
    }

    @Test
    void aTheatronManagedStagedUpdateIsNotASecondOperatorCandidate() throws Exception {
        Path plugins = Files.createTempDirectory("provider-managed-staged");
        Path active = providerJar(
            plugins.resolve("theatron-provider-luckperms.jar"), "LuckPerms", "5.4.151", List.of());
        Path updates = plugins.resolve("update");
        Files.createDirectories(updates);
        providerJar(updates.resolve("theatron-provider-luckperms.jar"), "LuckPerms", "5.5.53", List.of());

        ProviderResolution resolution = new ProviderResolver(plugins, updates).resolve(
            REQUIREMENT, recommendation("a".repeat(64)),
            List.of(candidate("managed", "LuckPerms", List.of(), "5.4.151", true,
                getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of("LuckPerms"), "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, resolution.state());
        assertEquals(ProviderResolver.sha256(active).substring(0, 12), resolution.fingerprint());
    }

    @Test
    void aNameDigestOrManagedLookingFilenameNeverTransfersOwnership() throws Exception {
        Path plugins = Files.createTempDirectory("provider-ownership");
        Path jar = providerJar(
            plugins.resolve("theatron-provider-luckperms.jar"), "LuckPerms", "5.5.53", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation(ProviderResolver.sha256(jar)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.5.53", true,
                getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.CERTIFIED, resolution.state());
        assertFalse(resolution.managed());
    }

    @Test
    void failedProbeIsFeatureScopedAndSuppressesAConflictingDownload() throws Exception {
        Path plugins = Files.createTempDirectory("provider-incompatible");
        Path jar = providerJar(plugins.resolve("LuckPerms.jar"), "LuckPerms", "5.6.1", List.of());

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("b".repeat(64)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.6.1", true,
                getClass().getClassLoader(), ProviderProbeResult.failed("User manager unavailable"))),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertEquals("permissions", resolution.affectedModule());
        assertTrue(resolution.reason().contains("User manager unavailable"));
        assertFalse(resolution.shouldProvision());
        assertTrue(Files.exists(jar));
    }

    @Test
    void providerReasonRemovesPrivateKeysCompleteDigestsAndControlCharacters() throws Exception {
        Path plugins = Files.createTempDirectory("provider-sanitized-reason");
        providerJar(plugins.resolve("LuckPerms.jar"), "LuckPerms", "5.6.1", List.of());
        String secretDigest = "a".repeat(64);

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("b".repeat(64)),
            List.of(candidate("lp-instance", "LuckPerms", List.of(), "5.6.1", true,
                getClass().getClassLoader(), ProviderProbeResult.failed(
                    "bad bytes " + secretDigest + " at provider/private/LuckPerms.jar\nretry"))),
            Set.of(), "permissions", PROBED_AT);

        assertFalse(resolution.reason().contains(secretDigest));
        assertFalse(resolution.reason().contains("provider/private"));
        assertFalse(resolution.reason().contains("\n"));
        assertTrue(resolution.reason().length() <= 500);
    }

    @Test
    void genuineAbsencePreservesRecommendedProvisioning() throws Exception {
        Path plugins = Files.createTempDirectory("provider-missing");

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("c".repeat(64)),
            List.of(),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.MISSING, resolution.state());
        assertTrue(resolution.shouldProvision());
        assertEquals("LuckPerms", resolution.recommendedPlugin());
        assertEquals("5.5.53", resolution.recommendedVersion());
    }

    @Test
    void malformedDeclaredJarIsAnIncompatibleConflictRatherThanGenuineAbsence() throws Exception {
        Path plugins = Files.createTempDirectory("provider-malformed");
        Files.writeString(plugins.resolve("LuckPerms-operator.jar"), "not a jar");

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)), List.of(), Set.of(),
            "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, resolution.state());
        assertFalse(resolution.shouldProvision());
        assertTrue(resolution.reason().contains("unreadable"));
    }

    @Test
    void descriptorAliasSelectsOneCanonicalLoadedPluginInstance() throws Exception {
        Path plugins = Files.createTempDirectory("provider-alias");
        Path jar = providerJar(plugins.resolve("fork.jar"), "TrustedPermissionsFork", "1.2.3", List.of("LuckPerms"));
        ClassLoader selectedLoader = new URLClassLoader(new java.net.URL[0]);

        ProviderResolution resolution = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("d".repeat(64)),
            List.of(candidate("one-instance", "TrustedPermissionsFork", List.of("LuckPerms"), "1.2.3",
                true, selectedLoader, ProviderProbeResult.passed(), jar)),
            Set.of(),
            "permissions",
            PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, resolution.state());
        assertEquals("TrustedPermissionsFork", resolution.selectedPlugin());
        assertSame(selectedLoader, resolution.selectedClassLoader());
    }

    @Test
    void disabledOrAmbiguousCandidatesFailClosedWithoutMutation() throws Exception {
        Path plugins = Files.createTempDirectory("provider-disabled-ambiguous");
        providerJar(plugins.resolve("luckperms.jar"), "LuckPerms", "5.5.53", List.of());

        ProviderResolution disabled = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("e".repeat(64)),
            List.of(candidate("disabled", "LuckPerms", List.of(), "5.5.53", false,
                getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of(), "permissions", PROBED_AT);
        ProviderResolution ambiguous = resolver(plugins).resolve(
            REQUIREMENT,
            recommendation("e".repeat(64)),
            List.of(
                candidate("one", "LuckPerms", List.of(), "5.5.53", true,
                    getClass().getClassLoader(), ProviderProbeResult.passed()),
                candidate("two", "LuckPerms", List.of(), "5.5.54", true,
                    getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of(), "permissions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, disabled.state());
        assertTrue(disabled.reason().contains("disabled"));
        assertEquals(ProviderResolution.State.INCOMPATIBLE, ambiguous.state());
        assertTrue(ambiguous.reason().toLowerCase(java.util.Locale.ROOT)
            .contains("multiple enabled candidates"));
    }

    private static ProviderResolver resolver(Path plugins) throws Exception {
        Path updates = plugins.resolve("update");
        Files.createDirectories(updates);
        return new ProviderResolver(plugins, updates);
    }

    private static Frames.Dependency recommendation(String sha256) {
        return new Frames.Dependency(
            "LuckPerms", "5.5.53", "provider/luckperms/LuckPerms.jar", sha256, true,
            List.of(CAPABILITY));
    }

    private static ProviderRuntimeCandidate candidate(
        String instanceId,
        String name,
        List<String> aliases,
        String version,
        boolean enabled,
        ClassLoader loader,
        ProviderProbeResult probe
    ) {
        return new ProviderRuntimeCandidate(instanceId, name, aliases, version, enabled, loader, probe);
    }

    private static ProviderRuntimeCandidate candidate(
        String instanceId,
        String name,
        List<String> aliases,
        String version,
        boolean enabled,
        ClassLoader loader,
        ProviderProbeResult probe,
        Path sourceJar
    ) {
        return new ProviderRuntimeCandidate(
            instanceId, name, aliases, version, enabled, loader, probe, sourceJar);
    }

    private static Path providerJar(Path path, String name, String version, List<String> aliases)
        throws Exception {
        String provides = aliases.isEmpty() ? "" : "provides: [" + String.join(", ", aliases) + "]\n";
        String descriptor = "name: " + name + "\nversion: " + version + "\nmain: test.Provider\n" + provides;
        return descriptorJar(path, descriptor);
    }

    private static Path descriptorJar(Path path, String descriptor) throws Exception {
        try (OutputStream output = Files.newOutputStream(path);
             JarOutputStream jar = new JarOutputStream(output)) {
            jar.putNextEntry(new JarEntry("paper-plugin.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
        return path;
    }
}
