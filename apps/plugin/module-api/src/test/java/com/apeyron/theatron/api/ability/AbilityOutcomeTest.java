package com.apeyron.theatron.api.ability;

import com.apeyron.theatron.api.player.PlayerHealingContract;
import org.junit.jupiter.api.Test;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

final class AbilityOutcomeTest {
    @Test void vocabularyIsExactlyTheSprintOutcomesWithStableWireCodes() {
        assertEquals(List.of("applied", "no-eligible-target", "denied", "insufficient-resource", "stale", "cancelled", "failed", "partial"),
            Arrays.stream(AbilityOutcome.values()).map(AbilityOutcome::code).toList());
    }

    @Test void healingCarriesARestoredAmountOnlyWhenApplied() {
        assertEquals(2.5, new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, 2.5).restored());
        assertThrows(IllegalArgumentException.class, () -> new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, 0));
        for (var outcome : AbilityOutcome.values()) {
            if (outcome == AbilityOutcome.APPLIED) continue;
            assertEquals(0, new PlayerHealingContract.Healing(outcome, 0).restored());
            assertThrows(IllegalArgumentException.class, () -> new PlayerHealingContract.Healing(outcome, 1), outcome.name());
        }
        for (double invalid : new double[]{-1, Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new PlayerHealingContract.Healing(AbilityOutcome.APPLIED, invalid));
        assertThrows(NullPointerException.class, () -> new PlayerHealingContract.Healing(null, 0));
    }

    @Test void healingRequestsAreFinitePositiveAndBounded() {
        var player = UUID.randomUUID();
        assertEquals(100_000, new PlayerHealingContract.Request(player, 100_000).amount());
        assertEquals(Double.MIN_VALUE, new PlayerHealingContract.Request(player, Double.MIN_VALUE).amount());
        for (double invalid : new double[]{0, -0.0, -1, Math.nextUp(100_000.0), Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new PlayerHealingContract.Request(player, invalid), Double.toString(invalid));
        assertThrows(NullPointerException.class, () -> new PlayerHealingContract.Request(null, 1));
    }
}
