package com.apeyron.theatron.api.world;

import static org.junit.jupiter.api.Assertions.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;

final class WorldEntityDashStrikesContractTest {
    @Test void explicitDashHasIndependentBoundsAndPreservesStrikeAttribution() {
        var strike = new WorldEntityStrikesContract.Strike(UUID.randomUUID(), new EntityTargetShape.Line(4, 0.5), 2, 6, "theatron:combat.thrust", 1);
        for (double speed : new double[] { 0, 0.5, 2 }) {
            var request = new WorldEntityDashStrikesContract.Request(strike, speed);
            assertSame(strike, request.strike());
            assertEquals(strike.playerId(), request.playerId());
            assertEquals(speed, request.dashSpeed());
        }
        for (double speed : new double[] { -0.01, 2.01, Double.NaN, Double.POSITIVE_INFINITY })
            assertThrows(IllegalArgumentException.class, () -> new WorldEntityDashStrikesContract.Request(strike, speed));
        assertThrows(NullPointerException.class, () -> new WorldEntityDashStrikesContract.Request(null, 0));
        assertEquals("1.1.0", WorldEntityStrikesContract.VERSION);
        assertNotEquals(WorldEntityStrikesContract.CAPABILITY.id(), WorldEntityDashStrikesContract.CAPABILITY.id());
    }
}
