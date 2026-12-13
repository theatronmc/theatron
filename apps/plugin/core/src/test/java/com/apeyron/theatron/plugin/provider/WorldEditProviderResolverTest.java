package com.apeyron.theatron.plugin.provider;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.link.Frames;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.OutputStream;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class WorldEditProviderResolverTest {
    private static final ProviderRequirement REQUIREMENT = new ProviderRequirement(
        "worldedit.api.v7", List.of("FastAsyncWorldEdit", "WorldEdit"), "FastAsyncWorldEdit");
    private static final Instant PROBED_AT = Instant.parse("2026-09-02T12:00:00Z");

    @Test
    void exactRecommendedFaweBytesAreCertified(@TempDir Path plugins) throws Exception {
        Path jar = providerJar(plugins.resolve("fawe.jar"),
            "FastAsyncWorldEdit", "2.15.4", List.of("WorldEdit"));
        ClassLoader loader = new URLClassLoader(new java.net.URL[0]);

        ProviderResolution result = resolver(plugins).resolve(
            REQUIREMENT, recommendation(ProviderResolver.sha256(jar)),
            List.of(candidate("fawe-object", "FastAsyncWorldEdit", List.of("WorldEdit"),
                "2.15.4", loader, ProviderProbeResult.passed(), jar)),
            Set.of(), "regions", PROBED_AT);

        assertEquals(ProviderResolution.State.CERTIFIED, result.state());
        assertEquals("FastAsyncWorldEdit", result.selectedPlugin());
        assertSame(loader, result.selectedClassLoader());
        assertFalse(result.shouldProvision());
    }

    @Test
    void operatorOwnedWorldEditRunsUnverifiedAndSuppressesFaweProvisioning(@TempDir Path plugins)
        throws Exception {
        providerJar(plugins.resolve("worldedit.jar"), "WorldEdit", "7.3.9", List.of());

        ProviderResolution result = resolver(plugins).resolve(
            REQUIREMENT, recommendation("a".repeat(64)),
            List.of(candidate("worldedit-object", "WorldEdit", List.of(), "7.3.9",
                getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of(), "regions", PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, result.state());
        assertEquals("WorldEdit", result.selectedPlugin());
        assertEquals("FastAsyncWorldEdit", result.recommendedPlugin());
        assertFalse(result.shouldProvision());
    }

    @Test
    void operatorOwnedNonExactFaweAlsoRunsUnverifiedWithoutReplacingIt(@TempDir Path plugins)
        throws Exception {
        Path jar = providerJar(plugins.resolve("fawe-dev.jar"),
            "FastAsyncWorldEdit", "2.15.5-SNAPSHOT", List.of("WorldEdit"));

        ProviderResolution result = resolver(plugins).resolve(
            REQUIREMENT, recommendation("f".repeat(64)),
            List.of(candidate("fawe-object", "FastAsyncWorldEdit", List.of("WorldEdit"),
                "2.15.5-SNAPSHOT", getClass().getClassLoader(), ProviderProbeResult.passed(), jar)),
            Set.of(), "regions", PROBED_AT);

        assertEquals(ProviderResolution.State.UNVERIFIED, result.state());
        assertEquals("FastAsyncWorldEdit", result.selectedPlugin());
        assertFalse(result.shouldProvision());
    }

    @Test
    void distinctWorldEditAndFaweCandidatesFailClosedWithoutProvisioning(@TempDir Path plugins)
        throws Exception {
        providerJar(plugins.resolve("worldedit.jar"), "WorldEdit", "7.3.9", List.of());
        providerJar(plugins.resolve("fawe.jar"),
            "FastAsyncWorldEdit", "2.15.4", List.of("WorldEdit"));

        ProviderResolution result = resolver(plugins).resolve(
            REQUIREMENT, recommendation("b".repeat(64)),
            List.of(
                candidate("worldedit-object", "WorldEdit", List.of(), "7.3.9",
                    getClass().getClassLoader(), ProviderProbeResult.passed()),
                candidate("fawe-object", "FastAsyncWorldEdit", List.of("WorldEdit"), "2.15.4",
                    getClass().getClassLoader(), ProviderProbeResult.passed())),
            Set.of(), "regions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, result.state());
        assertTrue(result.reason().contains("keep only one"));
        assertTrue(result.reason().contains("FastAsyncWorldEdit"));
        assertTrue(result.reason().contains("WorldEdit"));
        assertFalse(result.shouldProvision());
    }

    @Test
    void failedWorldEditProbeLeavesTheOperatorJarUntouchedAndSuppressesFawe(@TempDir Path plugins)
        throws Exception {
        providerJar(plugins.resolve("worldedit.jar"), "WorldEdit", "7.3.9", List.of());

        ProviderResolution result = resolver(plugins).resolve(
            REQUIREMENT, recommendation("c".repeat(64)),
            List.of(candidate("worldedit-object", "WorldEdit", List.of(), "7.3.9",
                getClass().getClassLoader(), ProviderProbeResult.failed("Region API unavailable"))),
            Set.of(), "regions", PROBED_AT);

        assertEquals(ProviderResolution.State.INCOMPATIBLE, result.state());
        assertTrue(result.reason().contains("Region API unavailable"));
        assertFalse(result.shouldProvision());
        assertTrue(Files.exists(plugins.resolve("worldedit.jar")));
    }

    @Test
    void genuineAbsenceAllowsOnlyTheFaweRecommendationToBeProvisioned(@TempDir Path plugins)
        throws Exception {
        ProviderResolution result = resolver(plugins).resolve(
            REQUIREMENT, recommendation("d".repeat(64)), List.of(), Set.of(), "regions", PROBED_AT);

        assertEquals(ProviderResolution.State.MISSING, result.state());
        assertEquals("FastAsyncWorldEdit", result.recommendedPlugin());
        assertTrue(result.shouldProvision());
    }

    private static ProviderResolver resolver(Path plugins) throws Exception {
        Path updates = plugins.resolve("update");
        Files.createDirectories(updates);
        return new ProviderResolver(plugins, updates);
    }

    private static Frames.Dependency recommendation(String sha256) {
        return new Frames.Dependency(
            "FastAsyncWorldEdit", "2.15.4", "provider/fastasyncworldedit/fawe.jar",
            sha256, true, List.of("worldedit.api.v7"));
    }

    private static ProviderRuntimeCandidate candidate(
        String instanceId,
        String name,
        List<String> aliases,
        String version,
        ClassLoader loader,
        ProviderProbeResult probe
    ) {
        return new ProviderRuntimeCandidate(
            instanceId, name, aliases, version, true, loader, probe);
    }

    private static ProviderRuntimeCandidate candidate(
        String instanceId,
        String name,
        List<String> aliases,
        String version,
        ClassLoader loader,
        ProviderProbeResult probe,
        Path sourceJar
    ) {
        return new ProviderRuntimeCandidate(
            instanceId, name, aliases, version, true, loader, probe, sourceJar);
    }

    private static Path providerJar(Path path, String name, String version, List<String> aliases)
        throws Exception {
        String provides = aliases.isEmpty() ? "" : "provides: [" + String.join(", ", aliases) + "]\n";
        String descriptor = "name: " + name + "\nversion: " + version
            + "\nmain: test.Provider\n" + provides;
        try (OutputStream output = Files.newOutputStream(path);
             JarOutputStream jar = new JarOutputStream(output)) {
            jar.putNextEntry(new JarEntry("paper-plugin.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
        return path;
    }
}
