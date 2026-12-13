package com.apeyron.theatron.module.content;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class ExperiencePointsTest {
    @BeforeEach void setUp() { MockBukkit.mock(); }
    @AfterEach void tearDown() { MockBukkit.unmock(); }

    @Test void curveMatchesVanillaAtEveryBandBoundaryAndStaysContinuous() {
        assertEquals(0, ExperiencePoints.atLevel(0));
        assertEquals(352, ExperiencePoints.atLevel(16));
        assertEquals(394, ExperiencePoints.atLevel(17));
        assertEquals(1_395, ExperiencePoints.atLevel(30));
        assertEquals(1_507, ExperiencePoints.atLevel(31));
        assertEquals(1_628, ExperiencePoints.atLevel(32));
        for (int level = 0; level < 500; level++)
            assertEquals(ExperiencePoints.toNext(level), ExperiencePoints.atLevel(level + 1) - ExperiencePoints.atLevel(level),
                "level " + level);
    }

    @Test void settingPointsRoundTripsThroughLevelAndProgressExactly() {
        var player = MockBukkit.getMock().addPlayer();
        for (long points : new long[] {0, 1, 6, 7, 351, 352, 353, 1_394, 1_395, 1_628, 25_000, 100_000}) {
            ExperiencePoints.set(player, points);
            assertEquals(points, ExperiencePoints.total(player), "points " + points);
            assertEquals(points, ExperiencePoints.atLevel(player.getLevel())
                + Math.round((double) player.getExp() * ExperiencePoints.toNext(player.getLevel())));
        }
    }
}
