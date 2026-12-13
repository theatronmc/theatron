package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemExperienceContract.Bottled;
import com.apeyron.theatron.api.content.ItemExperienceContract.Request;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ItemExperienceContractTest {
    private static final UUID PLAYER = UUID.randomUUID();
    private static final UUID SOURCE = UUID.randomUUID();
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", "theatron:bottler");

    @Test void bottlingReportsOnlyTheSharedOutcomesThatFitIt() {
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.APPLIED, AbilityOutcome.INSUFFICIENT_RESOURCE,
                AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE, AbilityOutcome.DENIED})
            assertEquals(outcome, new Bottled(outcome, "").outcome());
        // A bottling commits whole or not at all, no provider can fail after its checks, and nothing cancels it.
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.PARTIAL, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED})
            assertThrows(IllegalArgumentException.class, () -> new Bottled(outcome, ""), outcome.code());
        assertThrows(IllegalArgumentException.class, () -> new Bottled(AbilityOutcome.DENIED, "x".repeat(257)));
        assertThrows(NullPointerException.class, () -> new Bottled(null, ""));
        assertThrows(NullPointerException.class, () -> new Bottled(AbilityOutcome.APPLIED, null));
        assertEquals("insufficient-resource", AbilityOutcome.INSUFFICIENT_RESOURCE.code());
    }

    @Test void aRequestNeverYieldsMoreExperienceThanItCosts() {
        assertEquals(7, new Request(PLAYER, ITEM, SOURCE, 7, 1, 0).experience());
        assertThrows(IllegalArgumentException.class, () -> new Request(PLAYER, ITEM, SOURCE, 6, 1, 0));
        assertThrows(IllegalArgumentException.class, () -> new Request(PLAYER, ITEM, SOURCE, 1_000, 65, 0));
        assertThrows(IllegalArgumentException.class, () -> new Request(PLAYER, ITEM, SOURCE, 100_001, 1, 0));
        assertThrows(IllegalArgumentException.class, () -> new Request(PLAYER, ITEM, SOURCE, 7, 1, 1_025));
        assertThrows(IllegalArgumentException.class,
            () -> new Request(PLAYER, new RuntimeResourceReference("theatron:block", "theatron:bottler"), SOURCE, 7, 1, 0));
    }
}
