package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.module.citizens.NpcProximityTracker.Position;
import org.junit.jupiter.api.Test;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

final class NpcProximityTrackerTest {
    private static final UUID ADA = UUID.randomUUID(), BOB = UUID.randomUUID();
    private static final Position NPC = at(0, 64, 0);

    @Test void reportsAnEntryOnceStaysSilentInsideAndReArmsAfterLeaving() {
        var tracker = new NpcProximityTracker();
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, Map.of(ADA, at(10, 64, 0))));
        assertEquals(Set.of(ADA), tracker.update("ada", NPC, 4, Map.of(ADA, at(3, 64, 0))));
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, Map.of(ADA, at(1, 64, 1))));
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, Map.of(ADA, at(5, 64, 0))));
        assertEquals(Set.of(ADA), tracker.update("ada", NPC, 4, Map.of(ADA, at(0, 64, 4))));
    }

    @Test void measuresTheRadiusInThreeDimensionsAndOnlyInTheNpcsWorld() {
        var tracker = new NpcProximityTracker();
        // Every axis is within 4 blocks, the 3D distance (about 4.33) is not.
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, Map.of(ADA, at(2.5, 66.5, 2.5))));
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, Map.of(ADA, at(0, 69, 0))));
        assertEquals(Set.of(ADA), tracker.update("ada", NPC, 4, Map.of(ADA, at(0, 67.5, 0))));
        assertEquals(Set.of(), tracker.update("ada", NPC, 16, Map.of(BOB, new Position("world_nether", 0, 64, 0))));
        assertEquals(Set.of(BOB), tracker.update("ada", NPC, 16, Map.of(BOB, at(12, 64, 0))));
    }

    @Test void tracksEveryNpcOnItsOwn() {
        var tracker = new NpcProximityTracker();
        var players = Map.of(ADA, at(1, 64, 0));
        assertEquals(Set.of(ADA), tracker.update("ada", NPC, 4, players));
        assertEquals(Set.of(ADA), tracker.update("bob", at(2, 64, 0), 4, players));
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, players));
    }

    @Test void aPlayerMissingFromAnUpdateOrADroppedNpcReportsTheNextEntryAgain() {
        var tracker = new NpcProximityTracker();
        var players = Map.of(ADA, at(1, 64, 0), BOB, at(-1, 64, 0));
        assertEquals(Set.of(ADA, BOB), tracker.update("ada", NPC, 4, players));
        // Ada is offline (or skipped) for one update, then back where she stood.
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, Map.of(BOB, at(-1, 64, 0))));
        assertEquals(Set.of(ADA), tracker.update("ada", NPC, 4, players));
        tracker.retain(Set.of("ada"));
        assertEquals(Set.of(), tracker.update("ada", NPC, 4, players));
        tracker.retain(Set.of());
        assertEquals(Set.of(ADA, BOB), tracker.update("ada", NPC, 4, players));
    }

    private static Position at(double x, double y, double z) { return new Position("world", x, y, z); }
}
