package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemThrustContract.Charge;
import com.apeyron.theatron.api.content.ItemThrustContract.Charged;
import com.apeyron.theatron.api.content.ItemThrustContract.Release;
import com.apeyron.theatron.api.content.ItemThrustContract.Released;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.OptionalDouble;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ItemThrustContractTest {
    private static final UUID PLAYER = UUID.randomUUID();
    private static final UUID SOURCE = UUID.randomUUID();
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", "theatron:spear");
    private static final RuntimeResourceReference NOT_AN_ITEM = new RuntimeResourceReference("theatron:block", "theatron:spear");

    @Test void chargesAreBoundedByTheSprintDurationLimit() {
        assertEquals(1_200, new Charge(PLAYER, ITEM, SOURCE, 1_200, 1, 1_200).maximumHoldTicks());
        assertEquals(0, new Charge(PLAYER, ITEM, SOURCE, 1, 0, 1).minimumCharge());
        for (int ticks : new int[] {0, -1, 1_201}) {
            assertThrows(IllegalArgumentException.class, () -> new Charge(PLAYER, ITEM, SOURCE, ticks, 0.5, 1_200), "charge " + ticks);
            assertThrows(IllegalArgumentException.class, () -> new Charge(PLAYER, ITEM, SOURCE, 1, 0.5, ticks), "hold " + ticks);
        }
        assertThrows(IllegalArgumentException.class, () -> new Charge(PLAYER, ITEM, SOURCE, 61, 0.5, 60),
            "a charge that cannot fill before the hold ends");
        for (double minimum : new double[] {-0.01, Math.nextUp(1.0), Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Charge(PLAYER, ITEM, SOURCE, 12, minimum, 60), "minimum " + minimum);
        assertThrows(IllegalArgumentException.class, () -> new Charge(PLAYER, NOT_AN_ITEM, SOURCE, 12, 0.3, 60));
        assertThrows(NullPointerException.class, () -> new Charge(null, ITEM, SOURCE, 12, 0.3, 60));
        assertThrows(NullPointerException.class, () -> new Charge(PLAYER, null, SOURCE, 12, 0.3, 60));
        assertThrows(NullPointerException.class, () -> new Charge(PLAYER, ITEM, null, 12, 0.3, 60));
        assertEquals(SOURCE, new Release(PLAYER, ITEM, SOURCE).sourceId());
        assertThrows(IllegalArgumentException.class, () -> new Release(PLAYER, NOT_AN_ITEM, SOURCE));
        assertThrows(NullPointerException.class, () -> new Release(null, ITEM, SOURCE));
        assertThrows(NullPointerException.class, () -> new Release(PLAYER, ITEM, null));
        assertThrows(NullPointerException.class, () -> new Release(PLAYER, null, SOURCE));
    }

    @Test void outcomesCarryOnlyWhatFitsThem() {
        assertTrue(new Charged(AbilityOutcome.APPLIED, true, "started").started());
        assertFalse(new Charged(AbilityOutcome.APPLIED, false, "kept").started());
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.STALE, AbilityOutcome.DENIED}) {
            assertEquals(outcome, new Charged(outcome, false, "").outcome());
            assertThrows(IllegalArgumentException.class, () -> new Charged(outcome, true, ""), outcome.code());
            assertEquals(outcome, new Released(outcome, OptionalDouble.empty(), "").outcome());
        }
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.CANCELLED, AbilityOutcome.PARTIAL, AbilityOutcome.NO_ELIGIBLE_TARGET,
                AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.FAILED})
            assertThrows(IllegalArgumentException.class, () -> new Charged(outcome, false, ""), outcome.code());
        assertThrows(IllegalArgumentException.class, () -> new Charged(AbilityOutcome.APPLIED, true, "x".repeat(257)));

        assertEquals(0, new Released(AbilityOutcome.APPLIED, OptionalDouble.of(0), "").charge().getAsDouble());
        assertEquals(1, new Released(AbilityOutcome.APPLIED, OptionalDouble.of(1), "").charge().getAsDouble());
        assertEquals(AbilityOutcome.CANCELLED, new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "").outcome());
        assertThrows(IllegalArgumentException.class, () -> new Released(AbilityOutcome.APPLIED, OptionalDouble.empty(), ""));
        assertThrows(IllegalArgumentException.class, () -> new Released(AbilityOutcome.CANCELLED, OptionalDouble.of(0.5), ""));
        for (double charge : new double[] {-0.01, Math.nextUp(1.0), Double.NaN})
            assertThrows(IllegalArgumentException.class, () -> new Released(AbilityOutcome.APPLIED, OptionalDouble.of(charge), ""), "charge " + charge);
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.PARTIAL, AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.FAILED})
            assertThrows(IllegalArgumentException.class, () -> new Released(outcome, OptionalDouble.empty(), ""), outcome.code());
        assertThrows(IllegalArgumentException.class, () -> new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "x".repeat(257)));
    }
}
