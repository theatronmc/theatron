package com.apeyron.theatron.module.bedrock;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.OptionalInt;

import static org.junit.jupiter.api.Assertions.*;

/**
 * A host that pins Geyser's Bedrock port (the Theatron Launcher, on its front door's port) wins over
 * Geyser copying Paper's internal port: Geyser lets {@code clone-remote-port} beat the property.
 */
final class GeyserPortTest {
    @TempDir Path folder;

    @Test
    void onlyAPortNumberIsAHostPinnedPort() {
        assertEquals(OptionalInt.of(64413), ProviderConfigs.hostPinnedPort("64413"));
        for (String value : new String[]{null, "", "server", "0", "65536", "-1", "64413 ", "6441x", "999999"}) {
            assertTrue(ProviderConfigs.hostPinnedPort(value).isEmpty(), String.valueOf(value));
        }
    }

    @Test
    void aSeededCloneIsTurnedOffAndEveryOtherByteStays() throws Exception {
        String seeded = "bedrock:\n  address: 0.0.0.0\n  port: 19132\n  clone-remote-port: true   # Theatron\n"
            + "advanced:\n  bedrock:\n    clone-remote-port: true\n";
        Path config = folder.resolve("config.yml");
        Files.writeString(config, seeded);

        assertEquals(ProviderConfigs.GeyserEdit.WRITTEN, ProviderConfigs.disableCloneRemotePort(config));

        assertEquals(seeded.replace("  clone-remote-port: true   # Theatron\n", "  clone-remote-port: false   # Theatron\n"),
            Files.readString(config));
        assertEquals(ProviderConfigs.GeyserEdit.UNCHANGED, ProviderConfigs.disableCloneRemotePort(config));
    }

    @Test
    void anAbsentFileOrKeyIsGeysersDefaultAndNothingIsWritten() throws Exception {
        assertEquals(ProviderConfigs.GeyserEdit.UNCHANGED, ProviderConfigs.disableCloneRemotePort(folder.resolve("absent.yml")));
        Path config = folder.resolve("config.yml");
        Files.writeString(config, ProviderConfigs.GEYSER_PROXY_SEED);

        assertEquals(ProviderConfigs.GeyserEdit.UNCHANGED, ProviderConfigs.disableCloneRemotePort(config));

        assertEquals(ProviderConfigs.GEYSER_PROXY_SEED, Files.readString(config));
    }
}
