package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.provider.ManagedProviders;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.*;

/** Geyser's one-time seed (ADR-0147 §7, Sprint 194.0 spike §3). */
final class GeyserSeedTest {
    @TempDir Path folder;

    @Test
    void oneKeyChangesInGeysersOwnFileAndEveryOtherByteStays() throws Exception {
        String original = fixture();
        Path config = folder.resolve("config.yml");
        Files.writeString(config, original);

        assertEquals(ProviderConfigs.GeyserSeed.DONE, ProviderConfigs.seedGeyser(config));

        String edited = Files.readString(config);
        assertEquals(original.replace("  clone-remote-port: false\n", "  clone-remote-port: true\n"), edited);
        assertEquals(changedLines(original, edited), List.of("  clone-remote-port: true"));
        // The Java server's port is `remote.port`; it is never the key this seed touches.
        assertTrue(edited.contains("  port: 19132\n") && edited.contains("  port: 25565\n"));
    }

    @Test
    void aSecondRunWritesNothing() throws Exception {
        Path config = folder.resolve("config.yml");
        Files.writeString(config, fixture());
        ProviderConfigs.seedGeyser(config);
        var modified = Files.getLastModifiedTime(config);
        String once = Files.readString(config);

        assertEquals(ProviderConfigs.GeyserSeed.DONE, ProviderConfigs.seedGeyser(config));

        assertEquals(once, Files.readString(config));
        assertEquals(modified, Files.getLastModifiedTime(config));
    }

    @Test
    void anAbsentKeyIsAddedBesideThePortAndLineEndingsArePreserved() {
        String crlf = "bedrock:\r\n  # comment\r\n  port: 19132\r\n  motd1: \"Geyser\"\r\nremote:\r\n  port: 25565\r\n";

        String edited = YamlLines.enableCloneRemotePort(crlf);

        assertEquals("bedrock:\r\n  # comment\r\n  port: 19132\r\n  clone-remote-port: true\r\n"
            + "  motd1: \"Geyser\"\r\nremote:\r\n  port: 25565\r\n", edited);
    }

    @Test
    void aTrailingCommentAndACustomIndentSurvive() {
        String text = "bedrock:\n    clone-remote-port:   false   # plugin only\nremote: {}\n";

        assertEquals("bedrock:\n    clone-remote-port:   true   # plugin only\nremote: {}\n",
            YamlLines.enableCloneRemotePort(text));
    }

    @Test
    void waitsForGeyserToWriteItsFileAndRefusesAShapeItDoesNotKnow() throws Exception {
        assertEquals(ProviderConfigs.GeyserSeed.WAITING, ProviderConfigs.seedGeyser(folder.resolve("absent.yml")));
        Path config = folder.resolve("config.yml");
        Files.writeString(config, "java:\n  port: 25565\n");

        assertEquals(ProviderConfigs.GeyserSeed.UNSUPPORTED, ProviderConfigs.seedGeyser(config));

        assertEquals("java:\n  port: 25565\n", Files.readString(config));
    }

    @Test
    void theSeedRunsOnlyForAnInstalledGeyserWithAPendingSeedThatIsRunning() {
        assertTrue(BedrockModule.geyserSeedDue(providers(ManagedProviders.Origin.INSTALLED, true), true));
        assertFalse(BedrockModule.geyserSeedDue(providers(ManagedProviders.Origin.INSTALLED, false), true),
            "never again once recorded");
        assertFalse(BedrockModule.geyserSeedDue(providers(ManagedProviders.Origin.ADOPTED, true), true),
            "never for the operator's Geyser");
        assertFalse(BedrockModule.geyserSeedDue(providers(null, false), true));
        assertFalse(BedrockModule.geyserSeedDue(providers(ManagedProviders.Origin.INSTALLED, true), false),
            "not on the boot that only placed the jar");
    }

    private static ManagedProviders providers(ManagedProviders.Origin geyser, boolean seedPending) {
        return new ManagedProviders() {
            @Override public Optional<Origin> origin(String name) {
                return "Geyser-Spigot".equals(name) ? Optional.ofNullable(geyser) : Optional.empty();
            }
            @Override public boolean ownsConfiguration(String name) { return geyser == Origin.INSTALLED; }
            @Override public boolean seedPending(String name) { return seedPending; }
            @Override public CompletableFuture<Void> completeSeed(String name) { return CompletableFuture.completedFuture(null); }
            @Override public Registration onPlanCommitted(Consumer<PlanCommit> listener) { return () -> {}; }
        };
    }

    private static List<String> changedLines(String before, String after) {
        List<String> a = before.lines().toList();
        List<String> b = after.lines().toList();
        assertEquals(a.size(), b.size());
        List<String> changed = new ArrayList<>();
        for (int i = 0; i < a.size(); i++) if (!a.get(i).equals(b.get(i))) changed.add(b.get(i));
        return changed;
    }

    private static String fixture() throws Exception {
        try (InputStream in = GeyserSeedTest.class.getResourceAsStream("/geyser-config.yml")) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
