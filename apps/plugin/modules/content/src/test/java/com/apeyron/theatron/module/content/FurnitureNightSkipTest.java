package com.apeyron.theatron.module.content;

import org.bukkit.World;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The furniture night skip's rule, as a pure function of a world's night. */
final class FurnitureNightSkipTest {

    private static FurnitureNightSkip.Night night(int percentage, int active, int deep) {
        return new FurnitureNightSkip.Night(World.Environment.NORMAL, true, false, true, percentage, active, deep);
    }

    @Test
    void enoughDeepSleepersForTheSleepingPercentageSkipTheNight() {
        assertTrue(FurnitureNightSkip.skips(night(100, 2, 2)));
        assertFalse(FurnitureNightSkip.skips(night(100, 2, 1)), "100%: everyone");
        assertTrue(FurnitureNightSkip.skips(night(50, 3, 2)), "ceil(3 × 50%) = 2");
        assertFalse(FurnitureNightSkip.skips(night(50, 3, 1)));
        assertTrue(FurnitureNightSkip.skips(night(0, 5, 1)), "at least one sleeper, even at 0%");
        assertFalse(FurnitureNightSkip.skips(night(0, 5, 0)), "never with nobody asleep");
        assertFalse(FurnitureNightSkip.skips(night(101, 1, 1)), "over 100%: never, as vanilla");
    }

    @Test
    void spectatorsAreNotActiveSoTheyNeverHoldTheNightBack() {
        // Two players and a spectator: the spectator is left out of `active` by the caller; one of two sleeping at 50% is enough.
        assertTrue(FurnitureNightSkip.skips(night(50, 2, 1)));
        assertFalse(FurnitureNightSkip.skips(night(50, 3, 1)), "counted as active, the third player would hold it back");
    }

    @Test
    void onlyDeepSleepersCount() {
        // The caller counts a sleeper only after DEEP_SLEEP_TICKS: lying down alone skips nothing.
        assertFalse(FurnitureNightSkip.skips(night(100, 1, 0)));
        assertTrue(FurnitureNightSkip.skips(night(100, 1, 1)));
        assertTrue(FurnitureNightSkip.DEEP_SLEEP_TICKS == 100, "vanilla's deep sleep");
    }

    @Test
    void aSleeperLyingByDayIsCheckedAgainAtDusk() {
        assertTrue(FurnitureNightSkip.untilDusk(6000) == FurnitureNightSkip.DUSK - 6000);
        assertTrue(FurnitureNightSkip.untilDusk(24000 * 5 + 1000) == FurnitureNightSkip.DUSK - 1000, "any day");
        assertTrue(FurnitureNightSkip.untilDusk(FurnitureNightSkip.DUSK + 10) == 20, "the sky still darkening");
        assertTrue(FurnitureNightSkip.untilDusk(23900) == 24000 - 23900 + FurnitureNightSkip.DUSK, "past the night: the next dusk");
    }

    @Test
    void theDayTheOtherDimensionsAndAFrozenClockAreNeverSkipped() {
        assertFalse(FurnitureNightSkip.skips(new FurnitureNightSkip.Night(World.Environment.NORMAL, false, false, true, 100, 1, 1)),
            "day, clear");
        assertTrue(FurnitureNightSkip.skips(new FurnitureNightSkip.Night(World.Environment.NORMAL, false, true, true, 100, 1, 1)),
            "a thunderstorm by day is slept through");
        assertFalse(FurnitureNightSkip.skips(new FurnitureNightSkip.Night(World.Environment.NETHER, true, false, true, 100, 1, 1)));
        assertFalse(FurnitureNightSkip.skips(new FurnitureNightSkip.Night(World.Environment.THE_END, true, false, true, 100, 1, 1)));
        assertFalse(FurnitureNightSkip.skips(new FurnitureNightSkip.Night(World.Environment.NORMAL, true, false, false, 100, 1, 1)),
            "the daylight cycle rule is off");
    }
}
