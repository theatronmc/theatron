package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Strike;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Struck;
import com.apeyron.theatron.api.world.WorldEntityTargetsContract.Selection;
import java.util.OptionalDouble;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class EntityStrikeContractsTest {
    private static final UUID PLAYER = UUID.randomUUID();
    private static final String CONE = "theatron:combat.cone";

    @Test void shapesCapsAndAmountsAreBoundedByTheContract() {
        for (double range : new double[] {0, Math.nextDown(1.0), Math.nextUp(32.0), -1, Double.NaN, Double.POSITIVE_INFINITY}) {
            assertThrows(IllegalArgumentException.class, () -> new EntityTargetShape.Cone(range, 60), "cone range " + range);
            assertThrows(IllegalArgumentException.class, () -> new EntityTargetShape.Line(range, 1), "line range " + range);
        }
        for (double angle : new double[] {0, Math.nextDown(1.0), Math.nextUp(180.0), 360, Double.NaN})
            assertThrows(IllegalArgumentException.class, () -> new EntityTargetShape.Cone(8, angle), "angle " + angle);
        for (double radius : new double[] {0, Math.nextDown(0.1), Math.nextUp(4.0), Double.NaN})
            assertThrows(IllegalArgumentException.class, () -> new EntityTargetShape.Line(8, radius), "radius " + radius);
        assertEquals(32, new EntityTargetShape.Cone(32, 180).range());
        assertEquals(1, new EntityTargetShape.Cone(1, 1).angle());
        assertEquals(4, new EntityTargetShape.Line(1, 4).radius());
        assertEquals(0.1, new EntityTargetShape.Line(32, 0.1).radius());

        var cone = new EntityTargetShape.Cone(8, 60);
        for (int cap : new int[] {0, -1, 17}) {
            assertThrows(IllegalArgumentException.class, () -> new Selection(PLAYER, cone, cap), "cap " + cap);
            assertThrows(IllegalArgumentException.class, () -> new Strike(PLAYER, cone, cap, 2, CONE), "strike cap " + cap);
        }
        assertThrows(NullPointerException.class, () -> new Selection(null, cone, 1));
        assertThrows(NullPointerException.class, () -> new Selection(PLAYER, null, 1));
        assertThrows(NullPointerException.class, () -> new Strike(PLAYER, null, 1, 2, CONE));
        // Damage reuses the confirmed damage bounds exactly.
        for (double amount : new double[] {0, Math.nextDown(0.01), Math.nextUp(2048.0), Double.NaN, Double.NEGATIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Strike(PLAYER, cone, 1, amount, CONE), "amount " + amount);
        for (String ability : new String[] {"cone", "Theatron:cone", "theatron:"})
            assertThrows(IllegalArgumentException.class, () -> new Strike(PLAYER, cone, 1, 2, ability), ability);
        var strike = new Strike(PLAYER, cone, 16, 2048, CONE);
        assertEquals(new Selection(PLAYER, cone, 16), strike.selection());
        assertEquals(PLAYER, strike.playerId());
        // Knockback reuses entity knockback's bound, and a strike written as in 1.0 pushes nobody.
        for (double knockback : new double[] {-0.01, Math.nextUp(16.0), Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Strike(PLAYER, cone, 1, 2, CONE, knockback), "knockback " + knockback);
        assertEquals(0, strike.knockback());
        assertEquals(new Strike(PLAYER, cone, 16, 2048, CONE, 0), strike);
        assertEquals(16, new Strike(PLAYER, new EntityTargetShape.Line(32, 4), 16, 0.01, CONE, 16).knockback());
        assertEquals("1.1.0", WorldEntityStrikesContract.VERSION);
        var excluded = UUID.randomUUID();
        var filtered = new WorldEntityFilteredStrikesContract.Request(strike, Optional.of(excluded));
        assertEquals(PLAYER, filtered.playerId());
        assertEquals(strike, filtered.strike());
        assertEquals(Optional.of(excluded), filtered.excludedTarget());
        assertThrows(NullPointerException.class, () -> new WorldEntityFilteredStrikesContract.Request(null, Optional.empty()));
        assertThrows(NullPointerException.class, () -> new WorldEntityFilteredStrikesContract.Request(strike, null));
    }

    @Test void aStrikeReportsOnlyTheCountsAndAmountThatFitItsOutcome() {
        assertEquals(3, new Struck(AbilityOutcome.APPLIED, 3, 3, OptionalDouble.of(6), "").applied());
        assertEquals(1, new Struck(AbilityOutcome.PARTIAL, 3, 1, OptionalDouble.of(2), "").applied());
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.CANCELLED, AbilityOutcome.STALE,
                AbilityOutcome.DENIED, AbilityOutcome.FAILED}) {
            assertEquals(0, new Struck(outcome, 2, 0, OptionalDouble.empty(), "").applied());
            assertEquals(0, new Struck(outcome, 0, 0, OptionalDouble.empty(), "").selected());
            assertThrows(IllegalArgumentException.class, () -> new Struck(outcome, 2, 1, OptionalDouble.of(1), ""), outcome.code());
        }
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 3, 2, OptionalDouble.of(4), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 0, 0, OptionalDouble.empty(), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.PARTIAL, 3, 3, OptionalDouble.of(6), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.PARTIAL, 3, 0, OptionalDouble.empty(), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 1, 1, OptionalDouble.empty(), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.CANCELLED, 1, 0, OptionalDouble.of(1), ""));
        for (double dealt : new double[] {0, -1, Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 1, 1, OptionalDouble.of(dealt), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 17, 17, OptionalDouble.of(1), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.PARTIAL, 1, 2, OptionalDouble.of(1), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.INSUFFICIENT_RESOURCE, 0, 0, OptionalDouble.empty(), ""));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.FAILED, 0, 0, OptionalDouble.empty(), "x".repeat(257)));
    }
}
