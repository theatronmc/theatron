package com.apeyron.theatron.module.bedrock;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Geyser's PROXY protocol towards Paper follows Paper's own setting: on a Theatron Launcher server
 * (ADR-0150) Paper closes every connection without the header, and a Bedrock player reads "End of
 * stream" unless Geyser sends it.
 */
final class GeyserProxyProtocolTest {
    @TempDir Path folder;

    /** The shape Geyser 2.11 writes: the same key under advanced.java and advanced.bedrock. */
    private static final String GEYSER = """
        bedrock:
          address: 0.0.0.0
          port: 19132
        java:
          address: auto
        advanced:
          # Advanced networking options for the Geyser to Java server connection
          java:
            # Whether to enable HAPROXY protocol when connecting to the Java server.
            # IF YOU DON'T KNOW WHAT THIS IS, DON'T TOUCH IT!
            use-haproxy-protocol: false

            use-direct-connection: true
          # Advanced networking options for Geyser's Bedrock listener
          bedrock:
            use-haproxy-protocol: false
        config-version: 8
        """;

    private static final String PAPER_ON = """
        proxies:
          bungee-cord:
            online-mode: true
          proxy-protocol: true
          velocity:
            enabled: false
        """;

    @Test
    void readsPapersProxyProtocolOnlyWhenItSaysTrue() throws Exception {
        Path paper = folder.resolve("paper-global.yml");
        assertFalse(ProviderConfigs.paperProxyProtocol(paper), "no file: off");
        Files.writeString(paper, PAPER_ON);
        assertTrue(ProviderConfigs.paperProxyProtocol(paper));
        Files.writeString(paper, PAPER_ON.replace("proxy-protocol: true", "proxy-protocol: false"));
        assertFalse(ProviderConfigs.paperProxyProtocol(paper));
        // A same-named key nested elsewhere is not Paper's setting.
        Files.writeString(paper, "proxies:\n  velocity:\n    proxy-protocol: true\n");
        assertFalse(ProviderConfigs.paperProxyProtocol(paper));
    }

    @Test
    void theJavaConnectionKeyChangesAndEveryOtherByteStays() throws Exception {
        Path config = folder.resolve("config.yml");
        Files.writeString(config, GEYSER);

        assertEquals(ProviderConfigs.GeyserEdit.WRITTEN, ProviderConfigs.syncGeyserProxyProtocol(config, true));

        String edited = Files.readString(config);
        assertEquals(GEYSER.replace("    use-haproxy-protocol: false\n\n", "    use-haproxy-protocol: true\n\n"), edited);
        // The Bedrock listener's own PROXY setting is not the Java connection's.
        assertTrue(edited.contains("  bedrock:\n    use-haproxy-protocol: false\n"));
        assertEquals(Boolean.TRUE, ProviderConfigs.geyserProxyProtocol(config));
    }

    @Test
    void aMatchingFileIsNotWrittenAndPaperWithoutProxyTurnsItBackOff() throws Exception {
        Path config = folder.resolve("config.yml");
        Files.writeString(config, GEYSER);
        var modified = Files.getLastModifiedTime(config);

        assertEquals(ProviderConfigs.GeyserEdit.UNCHANGED, ProviderConfigs.syncGeyserProxyProtocol(config, false));
        assertEquals(modified, Files.getLastModifiedTime(config));

        ProviderConfigs.syncGeyserProxyProtocol(config, true);
        assertEquals(ProviderConfigs.GeyserEdit.WRITTEN, ProviderConfigs.syncGeyserProxyProtocol(config, false));
        assertEquals(GEYSER, Files.readString(config));
    }

    @Test
    void beforeGeysersFirstStartASeedFileHoldsTheKeyOnlyWhenPaperNeedsIt() throws Exception {
        Path config = folder.resolve("Geyser-Spigot").resolve("config.yml");

        assertEquals(ProviderConfigs.GeyserEdit.UNCHANGED, ProviderConfigs.syncGeyserProxyProtocol(config, false));
        assertFalse(Files.exists(config));

        assertEquals(ProviderConfigs.GeyserEdit.CREATED, ProviderConfigs.syncGeyserProxyProtocol(config, true));
        assertEquals(ProviderConfigs.GEYSER_PROXY_SEED, Files.readString(config));
        assertEquals(Boolean.TRUE, ProviderConfigs.geyserProxyProtocol(config));
        assertEquals("8", YamlLines.scalar(Files.readString(config), "config-version"));
        // Geyser's own complete file replaces the seed; the next sync then finds nothing to do.
        Files.writeString(config, GEYSER.replace("    use-haproxy-protocol: false\n\n", "    use-haproxy-protocol: true\n\n"));
        assertEquals(ProviderConfigs.GeyserEdit.UNCHANGED, ProviderConfigs.syncGeyserProxyProtocol(config, true));
    }

    @Test
    void aFileWithoutTheKeyIsRefusedAndLeftAlone() throws Exception {
        Path config = folder.resolve("config.yml");
        String older = "remote:\n  use-proxy-protocol: false\n";
        Files.writeString(config, older);

        assertEquals(ProviderConfigs.GeyserEdit.UNSUPPORTED, ProviderConfigs.syncGeyserProxyProtocol(config, true));
        assertEquals(older, Files.readString(config));
    }

    @Test
    void aTrailingCommentCrlfAndACustomIndentSurvive() {
        String text = "advanced:\r\n    java:\r\n        use-haproxy-protocol:   false   # mine\r\n";

        assertEquals("advanced:\r\n    java:\r\n        use-haproxy-protocol:   true   # mine\r\n",
            YamlLines.setScalar(text, "true", "advanced", "java", "use-haproxy-protocol"));
    }
}
