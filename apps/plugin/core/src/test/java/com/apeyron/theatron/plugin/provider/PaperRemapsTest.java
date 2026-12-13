package com.apeyron.theatron.plugin.provider;

import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.BuildIdentity;
import com.apeyron.theatron.plugin.link.Frames;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;

final class PaperRemapsTest {
    @TempDir Path plugins;
    private Path original;
    private Path runtime;
    private String pin;
    private ProviderResolver resolver;

    @BeforeEach
    void prepare() throws Exception {
        original = plugins.resolve("Citizens.jar");
        runtime = Files.createDirectory(plugins.resolve(".paper-remapped")).resolve("Citizens.jar");
        writeProvider(original, "installed");
        writeProvider(runtime, "transformed");
        pin = ProviderResolver.sha256(original);
        var remaps = new PaperRemaps(Map.of(pin, ProviderResolver.sha256(runtime)));
        resolver = new ProviderResolver(plugins, Files.createDirectory(plugins.resolve("update")), remaps);
    }

    @Test
    void requiresBothDigestsAndTheProbe() throws Exception {
        var result = resolve(resolver, "Citizens", runtime, pin, ProviderProbeResult.passed());
        assertEquals(ProviderResolution.State.CERTIFIED, result.state());
        assertEquals(pin.substring(0, 12), result.fingerprint());
        assertFalse(result.shouldProvision());
        assertBlocked(resolve(resolver, "Citizens", runtime, pin, ProviderProbeResult.failed("disabled")));
        assertBlocked(resolve(resolver, "Citizens", runtime, "a".repeat(64), ProviderProbeResult.passed()));
        writeProvider(runtime, "unexpected");
        assertBlocked(resolve(resolver, "Citizens", runtime, pin, ProviderProbeResult.passed()));
    }

    @Test
    void rejectsUnreviewedAndOrphanedCacheEntries() throws Exception {
        var production = new ProviderResolver(plugins, plugins.resolve("update"));
        assertBlocked(resolve(production, "Citizens", runtime, pin, ProviderProbeResult.passed()));
        writeProvider(original, "different");
        assertBlocked(resolve(resolver, "Citizens", runtime, pin, ProviderProbeResult.passed()));
        Files.delete(original);
        assertBlocked(resolve(resolver, "Citizens", runtime, pin, ProviderProbeResult.passed()));
    }

    @Test
    void matchingBytesCannotHideAStagedConflictOrAPathMismatch() throws Exception {
        Path other = Files.copy(runtime, runtime.resolveSibling("other.jar"));
        assertBlocked(resolve(resolver, "Citizens", other, pin, ProviderProbeResult.passed()));
        Files.copy(original, plugins.resolve("update/another.jar"));
        assertBlocked(resolve(resolver, "Citizens", runtime, pin, ProviderProbeResult.passed()));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "THEATRON_REMAPPED_FIXTURE", matches = ".+")
    void checksTheReviewedPairsFromAnOfflinePaperBoot() throws Exception {
        Path live = Path.of(System.getenv("THEATRON_REMAPPED_FIXTURE"));
        var production = new ProviderResolver(live, live.resolve("update"));
        for (String name : List.of("Citizens", "WorldGuard", "Dynmap")) {
            Path jar = live.resolve(name + ".jar");
            Path loaded = live.resolve(".paper-remapped").resolve(jar.getFileName());
            var result = resolve(production, name, loaded, ProviderResolver.sha256(jar), ProviderProbeResult.passed());
            if (BuildIdentity.target().equals("paper-1.21.4")) {
                assertEquals(ProviderResolution.State.CERTIFIED, result.state(), name + " " + result.reason());
            } else {
                assertBlocked(result);
            }
        }
    }

    private ProviderResolution resolve(ProviderResolver subject, String name, Path source, String digest,
                                       ProviderProbeResult probe) throws Exception {
        String capability = switch (name) {
            case "Citizens" -> ProviderCapabilities.CITIZENS_API_V2;
            case "WorldGuard" -> ProviderCapabilities.WORLD_GUARD_API_V7;
            case "Dynmap" -> ProviderCapabilities.DYNMAP_API_V3;
            default -> throw new IllegalArgumentException(name);
        };
        var requirement = new ProviderRequirement(capability, List.of(name), name);
        var dependency = new Frames.Dependency(name, "1", "provider/example.jar", digest, true,
            List.of(requirement.capability()));
        var candidate = new ProviderRuntimeCandidate("instance", name, List.of(), "1", true,
            getClass().getClassLoader(), probe, source);
        return subject.resolve(requirement, dependency, List.of(candidate), Set.of(), "example", Instant.EPOCH);
    }

    private void assertBlocked(ProviderResolution result) {
        assertEquals(ProviderResolution.State.INCOMPATIBLE, result.state());
        assertFalse(result.shouldProvision());
        assertNull(result.selectedClassLoader());
    }

    private void writeProvider(Path path, String content) throws Exception {
        try (var jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("plugin.yml"));
            jar.write("name: Citizens\nversion: 1\nmain: example.Provider\n".getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
            jar.putNextEntry(new JarEntry("marker"));
            jar.write(content.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }
}
