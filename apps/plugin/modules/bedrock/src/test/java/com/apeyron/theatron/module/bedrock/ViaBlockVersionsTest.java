package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.provider.ManagedProviders.Origin;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.OptionalInt;

import static org.junit.jupiter.api.Assertions.*;

/** ViaVersion's {@code block-versions} under Bedrock Support (ADR-0147 §6, spike §2). */
final class ViaBlockVersionsTest {
    private static final String VIA = """
        # Should we enable our hologram patch?
        hologram-patch: false
        #
        # Block specific Minecraft protocols that ViaVersion allows
        block-protocols: []
        # Block specific Minecraft protocols that ViaVersion allows
        # Use a range of versions, e.g. "<1.16" or ">1.17.1", or single versions.
        block-versions: []
        # Change the blocked disconnect message
        block-disconnect-msg: "You are using an unsupported Minecraft version!"
        """;
    /** The lane 1.21.4 and Geyser's 26.2 only (the engine's ["<lo", …between…, ">hi"]). */
    private static final List<String> SET_LIST =
        List.of("<1.21.4", "1.21.5", "1.21.6", "1.21.7", "1.21.8", "1.21.10", "1.21.11", "26.1", "26.1.2", ">26.2");
    private static final OptionalInt GEYSER_PROTOCOL = OptionalInt.of(776);

    @TempDir Path folder;

    @Test
    void anInstalledViaVersionGetsExactlyTheSetsListAndNothingElseChanges() throws Exception {
        Path config = write(VIA);

        assertTrue(sync(config, Origin.INSTALLED, section("26.2", SET_LIST)).changed());

        String expected = VIA.replace("block-versions: []\n", "block-versions: [\"<1.21.4\", \"1.21.5\", "
            + "\"1.21.6\", \"1.21.7\", \"1.21.8\", \"1.21.10\", \"1.21.11\", \"26.1\", \"26.1.2\", \">26.2\"]\n");
        assertEquals(expected, Files.readString(config));
        // Kept equal on every Set change, and untouched when already equal.
        assertFalse(sync(config, Origin.INSTALLED, section("26.2", SET_LIST)).changed());
        assertTrue(sync(config, Origin.INSTALLED, section("26.3", List.of("<1.21.4", ">26.3"))).changed());
        assertEquals(VIA.replace("block-versions: []\n", "block-versions: [\"<1.21.4\", \">26.3\"]\n"),
            Files.readString(config));
    }

    @Test
    void aBlockStyleListIsReplacedWholeEvenAcrossBlankAndCommentLines() throws Exception {
        String text = "a: 1\nblock-versions:\n  - \"<1.16\"\n\n  # the operator's note\n  - 1.17 # old\n\n# b\nb: 2\n";

        assertEquals(List.of("<1.16", "1.17"), YamlLines.values(text, "block-versions"));
        assertEquals("a: 1\nblock-versions: [\"<1.21.4\", \">26.2\"]\n\n  # the operator's note\n\n# b\nb: 2\n",
            YamlLines.replaceBlockVersions(text, List.of("<1.21.4", ">26.2")));
    }

    @Test
    void aShapeItCannotParseSafelyIsRefusedAndNotWritten() throws Exception {
        String multiline = VIA.replace("block-versions: []", "block-versions: [\"<1.16\",\n  \"1.17\"]");
        String nested = VIA.replace("block-versions: []", "block-versions:\n  - \"<1.16\"\n    extra: true");
        for (String text : List.of(multiline, nested)) {
            Path config = write(text);

            var result = sync(config, Origin.INSTALLED, section("26.2", SET_LIST));

            assertFalse(result.changed());
            assertTrue(result.problem().startsWith("ViaVersion config left unchanged"), result.problem());
            assertEquals(text, Files.readString(config));
        }
    }

    @Test
    void anAdoptedViaVersionLosesOnlyGeysersExactVersion() throws Exception {
        Path config = write(VIA.replace("block-versions: []", "block-versions: ['<1.20', 26.2, \"1.20.4\"] # mine"));

        var result = sync(config, Origin.ADOPTED, section("26.2", SET_LIST));

        assertTrue(result.changed());
        assertNull(result.problem());
        assertEquals(VIA.replace("block-versions: []", "block-versions: ['<1.20', \"1.20.4\"] # mine"),
            Files.readString(config));
        // Nothing else is ever written into an adopted ViaVersion, the Set's list included.
        assertFalse(sync(config, Origin.ADOPTED, section("26.2", SET_LIST)).changed());
    }

    @Test
    void aBlockStyleAdoptedListKeepsEveryOtherLineIncludingItsComments() throws Exception {
        String text = "block-versions:\n- \"<1.20\"\n\n# keep\n- 26.2\n- 1.20.4\nnext: true\n";

        assertEquals("block-versions:\n- \"<1.20\"\n\n# keep\n- 1.20.4\nnext: true\n",
            YamlLines.removeBlockedVersion(text, "26.2"));
        assertEquals("block-versions: []\n  # only\nnext: true\n",
            YamlLines.removeBlockedVersion("block-versions:\n  - 26.2\n  # only\nnext: true\n", "26.2"));
    }

    @Test
    void anOperatorRangeOrProtocolThatStillBlocksGeyserIsReportedNeverRewritten() throws Exception {
        String ranged = VIA.replace("block-versions: []", "block-versions: [\">1.21.8\"]");
        Path config = write(ranged);

        var range = sync(config, Origin.ADOPTED, section("26.2", SET_LIST));

        assertFalse(range.changed());
        assertEquals("ViaVersion block-versions \">1.21.8\" blocks Geyser's 26.2", range.problem());
        assertEquals(ranged, Files.readString(config));

        assertEquals("ViaVersion block-versions \"<27\" blocks Geyser's 26.2", sync(
            write(VIA.replace("block-versions: []", "block-versions: [26.2, \"<27\"]")),
            Origin.ADOPTED, section("26.2", SET_LIST)).problem(), "the exact entry goes, the range is reported");
        assertNull(sync(write(VIA.replace("block-versions: []", "block-versions: [\"<1.20\", \">26.3\"]")),
            Origin.ADOPTED, section("26.2", SET_LIST)).problem());

        String protocols = VIA.replace("block-protocols: []", "block-protocols: [776]");
        var protocol = sync(write(protocols), Origin.ADOPTED, section("26.2", SET_LIST));
        assertEquals("ViaVersion block-protocols 776 blocks Geyser's 26.2", protocol.problem());
    }

    @Test
    void anAdoptedViaVersionThatDoesNotBlockGeyserIsNotTouched() throws Exception {
        Path config = write(VIA.replace("block-versions: []", "block-versions:\n- \"<1.20\"\n- 1.20.4"));
        var before = Files.getLastModifiedTime(config);

        var result = sync(config, Origin.ADOPTED, section("26.2", SET_LIST));

        assertEquals(ProviderConfigs.ViaSync.NONE, result);
        assertEquals(before, Files.getLastModifiedTime(config));
    }

    @Test
    void nothingHappensWithoutAFileOrAManagedViaVersion() throws Exception {
        assertEquals(ProviderConfigs.ViaSync.NONE,
            sync(folder.resolve("absent.yml"), Origin.INSTALLED, section("26.2", SET_LIST)));
        Path config = write(VIA);
        assertEquals(ProviderConfigs.ViaSync.NONE, sync(config, null, section("26.2", SET_LIST)));
        assertEquals(VIA, Files.readString(config));
    }

    private static ProviderConfigs.ViaSync sync(Path config, Origin origin, BedrockSection section) throws Exception {
        return ProviderConfigs.syncViaBlockVersions(config, origin, section, GEYSER_PROTOCOL);
    }

    private Path write(String text) throws Exception {
        Path config = folder.resolve("config.yml");
        Files.writeString(config, text);
        return config;
    }

    private static BedrockSection section(String geyserJava, List<String> viaBlockVersions) {
        return new BedrockSection("set-1", 1, geyserJava, List.of("26.30"), "viaversion", viaBlockVersions);
    }
}
