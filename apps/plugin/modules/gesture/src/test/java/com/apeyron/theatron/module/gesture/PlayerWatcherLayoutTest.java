package com.apeyron.theatron.module.gesture;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/**
 * The compiled player watcher must be the one the lane's Paper server writes on the wire. The fixture
 * is captured from the pinned server jar ({@code bun run plugin:capture:player-watcher}), and each index
 * is compared by serializer network id under the lane's protocol, so a type PacketEvents encodes
 * differently, or does not know on this protocol, fails here instead of refusing every gesture in game.
 */
final class PlayerWatcherLayoutTest {
    @BeforeAll static void mappings() { TargetPacketFixture.install(); }

    @Test void everyWatcherIndexUsesTheSerializerThePinnedPaperBuildRegisters() throws IOException {
        String target = System.getProperty("theatron.target");
        List<String[]> captured = captured(target);
        var watcher = BaseBodyPresentation.PLAYER_WATCHER;
        assertEquals(captured.size(), watcher.size(), target + " player watcher size");
        for (String[] field : captured) {
            int index = Integer.parseInt(field[0]);
            int serializerId = Integer.parseInt(field[1]);
            var compiled = watcher.get(index);
            assertEquals(serializerId, compiled.getId(TargetPacketFixture.protocol()),
                () -> target + " index " + index + ": Paper defines " + field[3] + " with " + field[2]
                    + " (serializer " + serializerId + "), PlayerWatcherLayout compiles " + compiled.getName());
        }
    }

    private static List<String[]> captured(String target) throws IOException {
        try (InputStream input = PlayerWatcherLayoutTest.class.getResourceAsStream("/player-watcher/" + target + ".txt")) {
            assertNotNull(input, target + " has no captured player watcher; run bun run plugin:capture:player-watcher " + target);
            return new String(input.readAllBytes(), StandardCharsets.UTF_8).lines()
                .filter(line -> !line.isBlank() && !line.startsWith("#"))
                .map(line -> line.split(" "))
                .toList();
        }
    }
}
