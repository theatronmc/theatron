package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.content.CustomBlockEventsContract.Click;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Hand;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Interaction;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Kind;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.Occurrence;
import com.apeyron.theatron.api.content.CustomBlockEventsContract.StateChange;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CustomBlockContractsTest {
    private static final UUID WORLD = UUID.randomUUID();
    private static final BlockPosition CELL = new BlockPosition(WORLD, 3, 64, -2);
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", "theatron:bell");
    private static final CustomBlockReference BLOCK = new CustomBlockReference(CELL, CELL, ITEM, 0);

    @Test void aReferenceIsAnItemsBlockInOneWorldWithANonNegativeStateRevision() {
        assertEquals(WORLD, BLOCK.worldId());
        assertEquals(7, new CustomBlockReference(CELL, new BlockPosition(WORLD, 3, 65, -2), ITEM, 7).stateRevision());
        assertThrows(IllegalArgumentException.class, () -> new CustomBlockReference(CELL, new BlockPosition(UUID.randomUUID(), 3, 64, -2), ITEM, 0));
        assertThrows(IllegalArgumentException.class, () -> new CustomBlockReference(CELL, CELL,
            new RuntimeResourceReference("theatron:quest", "theatron:bell"), 0));
        assertThrows(IllegalArgumentException.class, () -> new CustomBlockReference(CELL, CELL, ITEM, -1));
        assertThrows(NullPointerException.class, () -> new CustomBlockReference(null, CELL, ITEM, 0));
        assertThrows(NullPointerException.class, () -> new CustomBlockReference(CELL, null, ITEM, 0));
        assertThrows(NullPointerException.class, () -> new CustomBlockReference(CELL, CELL, null, 0));
    }

    @Test void onlyInteractionsCarryABindingAndOnlyBreaksMayHaveNoPlayer() {
        UUID player = UUID.randomUUID();
        var interaction = new Interaction(Hand.MAIN, Click.RIGHT, true, "ring.bell:1");
        assertDoesNotThrow(() -> new Occurrence(Kind.PLACE, BLOCK, Optional.of(player), Optional.empty()));
        assertDoesNotThrow(() -> new Occurrence(Kind.BREAK, BLOCK, Optional.of(player), Optional.empty()));
        assertDoesNotThrow(() -> new Occurrence(Kind.BREAK, BLOCK, Optional.empty(), Optional.empty()));
        assertDoesNotThrow(() -> new Occurrence(Kind.INTERACT, BLOCK, Optional.of(player), Optional.of(interaction)));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.INTERACT, BLOCK, Optional.of(player), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.PLACE, BLOCK, Optional.of(player), Optional.of(interaction)));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.PLACE, BLOCK, Optional.empty(), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.INTERACT, BLOCK, Optional.empty(), Optional.of(interaction)));
        for (String id : new String[] {"", "-ring", "a".repeat(65), "ring bell", "ring/bell"})
            assertThrows(IllegalArgumentException.class, () -> new Interaction(Hand.MAIN, Click.LEFT, false, id), id);
        assertThrows(IllegalArgumentException.class, () -> new Interaction(Hand.MAIN, Click.LEFT, false, null));
        assertThrows(NullPointerException.class, () -> new Interaction(null, Click.LEFT, false, "ring"));
        assertThrows(NullPointerException.class, () -> new Interaction(Hand.OFF, null, false, "ring"));
    }

    @Test void readsAreReadOnlyAndTheEventContractIsAnIndependentSubscriptionSurface() {
        assertTrue(ReadOnlyModuleContract.class.isAssignableFrom(CustomBlockReadContract.class));
        assertFalse(ReadOnlyModuleContract.class.isAssignableFrom(CustomBlockEventsContract.class));
        assertEquals("theatron:custom-block-queries", CustomBlockReadContract.CAPABILITY.id());
        assertEquals("theatron:custom-block-events", CustomBlockEventsContract.CAPABILITY.id());
        assertEquals("1.0.0", CustomBlockReadContract.VERSION);
        assertEquals("1.1.0", CustomBlockEventsContract.VERSION);
    }

    @Test void aStateChangeIsAnAdditivePlayersOccurrenceThatCarriesExactlyItsStates() {
        UUID player = UUID.randomUUID();
        var change = new StateChange("off", "on", Optional.of("ring"));
        var occurrence = new Occurrence(Kind.STATE_CHANGED, BLOCK, Optional.of(player), Optional.empty(), Optional.of(change));
        assertEquals(Optional.of(change), occurrence.stateChange());
        // Every 1.0.0 occurrence keeps its four-value constructor and carries no state change.
        assertEquals(Optional.empty(), new Occurrence(Kind.PLACE, BLOCK, Optional.of(player), Optional.empty()).stateChange());
        assertDoesNotThrow(() -> new StateChange("off", "on", Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.STATE_CHANGED, BLOCK, Optional.of(player), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.STATE_CHANGED, BLOCK, Optional.empty(), Optional.empty(),
            Optional.of(change)));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.BREAK, BLOCK, Optional.empty(), Optional.empty(),
            Optional.of(change)));
        for (String id : new String[] {"", "On", "-on", "o".repeat(33), "on off", "on:1"}) {
            assertThrows(IllegalArgumentException.class, () -> new StateChange(id, "on", Optional.empty()), id);
            assertThrows(IllegalArgumentException.class, () -> new StateChange("off", id, Optional.empty()), id);
        }
        assertThrows(IllegalArgumentException.class, () -> new StateChange("off", "on", Optional.of("ring bell")));
        assertThrows(NullPointerException.class, () -> new StateChange("off", "on", null));
    }

    @Test void aStateRequestIsAnAtMostOnceSetOrToggleOfAnItemsBlockAtAKnownRevision() {
        UUID player = UUID.randomUUID();
        assertTrue(AtMostOnceModuleContract.class.isAssignableFrom(CustomBlockStateContract.class));
        assertEquals("theatron:custom-block-states", CustomBlockStateContract.CAPABILITY.id());
        assertEquals("1.0.0", CustomBlockStateContract.VERSION);
        assertEquals(16, CustomBlockStateContract.MAX_STATES);

        var set = CustomBlockStateContract.Request.set(player, CELL, ITEM, 3, "lit");
        assertEquals(CustomBlockStateContract.Mode.SET, set.mode());
        assertEquals(Optional.empty(), set.other());
        assertEquals(player, set.playerId());
        var toggle = CustomBlockStateContract.Request.toggle(player, CELL, ITEM, 0, "off", "on");
        assertEquals(Optional.of("on"), toggle.other());
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Request.toggle(player, CELL, ITEM, 0, "on", "on"));
        assertThrows(IllegalArgumentException.class, () -> new CustomBlockStateContract.Request(player, CELL, ITEM, 0,
            CustomBlockStateContract.Mode.SET, "on", Optional.of("off")));
        assertThrows(IllegalArgumentException.class, () -> new CustomBlockStateContract.Request(player, CELL, ITEM, 0,
            CustomBlockStateContract.Mode.TOGGLE, "on", Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Request.set(player, CELL, ITEM, -1, "on"));
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Request.set(player, CELL, ITEM, 0, "On"));
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Request.set(player, CELL,
            new RuntimeResourceReference("theatron:quest", "theatron:bell"), 0, "on"));
        assertThrows(NullPointerException.class, () -> CustomBlockStateContract.Request.set(null, CELL, ITEM, 0, "on"));
        assertThrows(NullPointerException.class, () -> CustomBlockStateContract.Request.set(player, null, ITEM, 0, "on"));

        var applied = new CustomBlockStateContract.Changed(AbilityOutcome.APPLIED, Optional.of(BLOCK), Optional.of("on"), "changed");
        assertEquals(Optional.of("on"), applied.state());
        for (AbilityOutcome refusal : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE, AbilityOutcome.DENIED,
            AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED}) {
            assertEquals(refusal, CustomBlockStateContract.Changed.refused(refusal, "no").outcome());
            assertThrows(IllegalArgumentException.class, () -> new CustomBlockStateContract.Changed(refusal, Optional.of(BLOCK),
                Optional.of("on"), "no"));
        }
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Changed.refused(AbilityOutcome.APPLIED, "no"));
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Changed.refused(AbilityOutcome.PARTIAL, "no"));
        assertThrows(IllegalArgumentException.class, () -> CustomBlockStateContract.Changed.refused(AbilityOutcome.STALE, "d".repeat(257)));
    }
}
