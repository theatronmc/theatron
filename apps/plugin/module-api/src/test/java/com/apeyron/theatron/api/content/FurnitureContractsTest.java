package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Hand;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Interaction;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Kind;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Occurrence;
import com.apeyron.theatron.api.content.FurnitureEventsContract.Origin;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class FurnitureContractsTest {
    private static final UUID WORLD = UUID.randomUUID();
    private static final BlockPosition ANCHOR = new BlockPosition(WORLD, 3, 64, -2);
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", "theatron:chair");
    private static final FurnitureReference CHAIR = new FurnitureReference(UUID.randomUUID(), ANCHOR, ITEM, 2, 0);

    @Test void aReferenceIsAnItemsInstanceWithABoundedOrientationAndANonNegativeRevision() {
        assertEquals(WORLD, CHAIR.worldId());
        assertEquals(7, new FurnitureReference(UUID.randomUUID(), ANCHOR, ITEM, 7, 3).orientation());
        assertThrows(IllegalArgumentException.class, () -> new FurnitureReference(UUID.randomUUID(), ANCHOR,
            new RuntimeResourceReference("theatron:quest", "theatron:chair"), 0, 0));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureReference(UUID.randomUUID(), ANCHOR, ITEM, 8, 0));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureReference(UUID.randomUUID(), ANCHOR, ITEM, -1, 0));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureReference(UUID.randomUUID(), ANCHOR, ITEM, 0, -1));
        assertThrows(NullPointerException.class, () -> new FurnitureReference(null, ANCHOR, ITEM, 0, 0));
        assertThrows(NullPointerException.class, () -> new FurnitureReference(UUID.randomUUID(), null, ITEM, 0, 0));
        assertThrows(NullPointerException.class, () -> new FurnitureReference(UUID.randomUUID(), ANCHOR, null, 0, 0));
    }

    @Test void onlyInteractionsCarryAnInteractionAndOnlyRemovalsMayHaveNoPlayer() {
        UUID player = UUID.randomUUID();
        var interaction = new Interaction(UUID.randomUUID(), Origin.HITBOX, Hand.MAIN, true);
        assertDoesNotThrow(() -> new Occurrence(Kind.PLACED, CHAIR, Optional.of(player), Optional.empty()));
        assertDoesNotThrow(() -> new Occurrence(Kind.REMOVED, CHAIR, Optional.of(player), Optional.empty()));
        assertDoesNotThrow(() -> new Occurrence(Kind.REMOVED, CHAIR, Optional.empty(), Optional.empty()));
        assertDoesNotThrow(() -> new Occurrence(Kind.INTERACTED, CHAIR, Optional.of(player), Optional.of(interaction)));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.INTERACTED, CHAIR, Optional.of(player), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.PLACED, CHAIR, Optional.of(player), Optional.of(interaction)));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.PLACED, CHAIR, Optional.empty(), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.INTERACTED, CHAIR, Optional.empty(), Optional.of(interaction)));
        assertThrows(NullPointerException.class, () -> new Interaction(null, Origin.HITBOX, Hand.MAIN, false));
        assertThrows(NullPointerException.class, () -> new Interaction(UUID.randomUUID(), null, Hand.MAIN, false));
        assertThrows(NullPointerException.class, () -> new Interaction(UUID.randomUUID(), Origin.REQUEST, null, false));
    }

    @Test void readsAreReadOnlyEventsAreASubscriptionSurfaceAndAdmissionIsAtMostOnce() {
        assertTrue(ReadOnlyModuleContract.class.isAssignableFrom(FurnitureReadContract.class));
        assertFalse(ReadOnlyModuleContract.class.isAssignableFrom(FurnitureEventsContract.class));
        assertFalse(AtMostOnceModuleContract.class.isAssignableFrom(FurnitureEventsContract.class));
        assertTrue(AtMostOnceModuleContract.class.isAssignableFrom(FurnitureInteractionContract.class));
        assertEquals("theatron:furniture-queries", FurnitureReadContract.CAPABILITY.id());
        assertEquals("theatron:furniture-events", FurnitureEventsContract.CAPABILITY.id());
        assertEquals("theatron:furniture-interactions", FurnitureInteractionContract.CAPABILITY.id());
        assertEquals("1.0.0", FurnitureReadContract.VERSION);
        assertEquals("1.3.0", FurnitureEventsContract.VERSION,
            "STATE_CHANGED, then an interaction's state, then the occupancy kinds, are additive");
        assertEquals("1.0.0", FurnitureInteractionContract.VERSION);
    }

    @Test void onlyStateChangesCarryAStateChangeBetweenTwoDifferentStateKeysAndEarlierKindsKeepTheirShape() {
        UUID player = UUID.randomUUID();
        UUID interaction = UUID.randomUUID();
        var change = new FurnitureEventsContract.StateChange(interaction, "chest:open", "chest:locked");
        var occurrence = new Occurrence(Kind.STATE_CHANGED, CHAIR, Optional.of(player), Optional.empty(), Optional.of(change));
        assertEquals("chest:locked", occurrence.stateChange().orElseThrow().to());
        assertEquals(interaction, occurrence.stateChange().orElseThrow().interactionId());
        // The shape every 1.0.0 kind had is unchanged: no state change, the four-value constructor.
        assertTrue(new Occurrence(Kind.PLACED, CHAIR, Optional.of(player), Optional.empty()).stateChange().isEmpty());
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.STATE_CHANGED, CHAIR, Optional.of(player), Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.INTERACTED, CHAIR, Optional.of(player),
            Optional.of(new Interaction(interaction, Origin.HITBOX, Hand.MAIN, false)), Optional.of(change)));
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.STATE_CHANGED, CHAIR, Optional.empty(), Optional.empty(),
            Optional.of(change)), "a state change is a player's click");
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.STATE_CHANGED, CHAIR, Optional.of(player),
            Optional.of(new Interaction(interaction, Origin.HITBOX, Hand.MAIN, false)), Optional.of(change)));
        assertThrows(NullPointerException.class, () -> new Occurrence(Kind.PLACED, CHAIR, Optional.of(player), Optional.empty(), null));
        for (String[] invalid : new String[][] {{"chest:open", "chest:open"}, {"open", "chest:locked"}, {"chest:open", "Chest:Locked"},
            {"chest:open", null}, {null, "chest:open"}, {"chest:open", "chest:" + "x".repeat(97)}}) {
            assertThrows(IllegalArgumentException.class, () -> new FurnitureEventsContract.StateChange(interaction, invalid[0], invalid[1]),
                invalid[0] + " -> " + invalid[1]);
        }
        assertThrows(NullPointerException.class, () -> new FurnitureEventsContract.StateChange(null, "chest:open", "chest:locked"));
        assertTrue(FurnitureEventsContract.STATE_KEY.matcher("theatron.furniture:lamp/on_2").matches());
        assertFalse(FurnitureEventsContract.STATE_KEY.matcher("lamp:on off").matches());
    }

    @Test void anInteractionCarriesTheStateItFoundAndKeepsTheShapeWithoutOne() {
        UUID interaction = UUID.randomUUID();
        var found = new Interaction(interaction, Origin.BARRIER, Hand.OFF, true, Optional.of("chest:closed"));
        assertEquals(Optional.of("chest:closed"), found.state());
        // The 1.1.0 shape: furniture without states.
        assertEquals(Optional.empty(), new Interaction(interaction, Origin.HITBOX, Hand.MAIN, false).state());
        assertEquals("chest:closed", new Occurrence(Kind.INTERACTED, CHAIR, Optional.of(UUID.randomUUID()), Optional.of(found))
            .interaction().orElseThrow().state().orElseThrow());
        for (String invalid : new String[] {"closed", "Chest:Closed", "chest:closed now", ""}) {
            assertThrows(IllegalArgumentException.class, () -> new Interaction(interaction, Origin.HITBOX, Hand.MAIN, false,
                Optional.of(invalid)), invalid);
        }
        assertThrows(NullPointerException.class, () -> new Interaction(interaction, Origin.HITBOX, Hand.MAIN, false, null));
    }

    @Test void aSeatRequestIsAtMostOnceNamesABoundedSeatAndOnlyASeatedOneNamesWhereThePlayerSits() {
        assertTrue(AtMostOnceModuleContract.class.isAssignableFrom(FurnitureSeatContract.class));
        assertFalse(ReadOnlyModuleContract.class.isAssignableFrom(FurnitureSeatContract.class));
        assertEquals("theatron:furniture-seats", FurnitureSeatContract.CAPABILITY.id());
        assertEquals("1.0.0", FurnitureSeatContract.VERSION);
        UUID player = UUID.randomUUID();
        var nearest = new FurnitureSeatContract.Request(player, CHAIR.instanceId(), ITEM, OptionalInt.empty());
        assertEquals(player, nearest.playerId());
        assertEquals(7, new FurnitureSeatContract.Request(player, CHAIR.instanceId(), ITEM, OptionalInt.of(7)).seat().getAsInt());
        for (int seat : new int[] {-1, FurnitureSeatContract.MAX_SEATS}) {
            assertThrows(IllegalArgumentException.class, () -> new FurnitureSeatContract.Request(player, CHAIR.instanceId(), ITEM,
                OptionalInt.of(seat)));
        }
        assertThrows(IllegalArgumentException.class, () -> new FurnitureSeatContract.Request(player, CHAIR.instanceId(),
            new RuntimeResourceReference("theatron:quest", "theatron:chair"), OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureSeatContract.Request(null, CHAIR.instanceId(), ITEM, OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureSeatContract.Request(player, null, ITEM, OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureSeatContract.Request(player, CHAIR.instanceId(), null, OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureSeatContract.Request(player, CHAIR.instanceId(), ITEM, null));

        UUID interaction = UUID.randomUUID();
        var seated = new FurnitureSeatContract.Seated(AbilityOutcome.APPLIED, Optional.of(CHAIR), OptionalInt.of(2), Optional.of(interaction),
            "seated");
        assertEquals(2, seated.seat().getAsInt());
        for (AbilityOutcome refusal : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.DENIED, AbilityOutcome.STALE,
            AbilityOutcome.CANCELLED, AbilityOutcome.FAILED}) {
            assertTrue(FurnitureSeatContract.Seated.refused(refusal, "no").seat().isEmpty());
            assertThrows(IllegalArgumentException.class, () -> new FurnitureSeatContract.Seated(refusal, Optional.of(CHAIR), OptionalInt.of(0),
                Optional.of(interaction), "no"));
        }
        assertThrows(IllegalArgumentException.class, () -> FurnitureSeatContract.Seated.refused(AbilityOutcome.PARTIAL, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureSeatContract.Seated.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "no"));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureSeatContract.Seated(AbilityOutcome.APPLIED, Optional.of(CHAIR),
            OptionalInt.empty(), Optional.of(interaction), "seated"));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureSeatContract.Seated(AbilityOutcome.APPLIED, Optional.of(CHAIR),
            OptionalInt.of(8), Optional.of(interaction), "seated"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureSeatContract.Seated.refused(AbilityOutcome.DENIED, "x".repeat(257)));
    }

    @Test void occupancyKindsCarryTheirOccupancyWithAReasonExactlyOnLeavingAndEarlierKindsKeepTheirShape() {
        UUID player = UUID.randomUUID();
        UUID interaction = UUID.randomUUID();
        var entered = new FurnitureEventsContract.Occupancy(interaction, 3, Optional.empty());
        var left = new FurnitureEventsContract.Occupancy(interaction, 3, Optional.of(FurnitureEventsContract.Release.MORNING));
        for (Kind kind : new Kind[] {Kind.SEATED, Kind.BED_ENTERED}) {
            var occurrence = new Occurrence(kind, CHAIR, Optional.of(player), Optional.empty(), Optional.empty(), Optional.of(entered));
            assertEquals(3, occurrence.occupancy().orElseThrow().spot());
            assertTrue(kind.occupancy() && !kind.leaving());
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(kind, CHAIR, Optional.of(player), Optional.empty(),
                Optional.empty(), Optional.of(left)), "taking a spot says no why");
        }
        for (Kind kind : new Kind[] {Kind.STOOD_UP, Kind.BED_LEFT}) {
            assertEquals(Optional.of(FurnitureEventsContract.Release.MORNING), new Occurrence(kind, CHAIR, Optional.of(player),
                Optional.empty(), Optional.empty(), Optional.of(left)).occupancy().orElseThrow().reason());
            assertTrue(kind.occupancy() && kind.leaving());
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(kind, CHAIR, Optional.of(player), Optional.empty(),
                Optional.empty(), Optional.of(entered)), "leaving a spot says why");
        }
        for (Kind kind : new Kind[] {Kind.SEATED, Kind.STOOD_UP, Kind.BED_ENTERED, Kind.BED_LEFT}) {
            var occupancy = kind.leaving() ? left : entered;
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(kind, CHAIR, Optional.of(player), Optional.empty()),
                kind + " without its occupancy");
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(kind, CHAIR, Optional.empty(), Optional.empty(),
                Optional.empty(), Optional.of(occupancy)), kind + " is a player's");
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(kind, CHAIR, Optional.of(player),
                Optional.of(new Interaction(interaction, Origin.HITBOX, Hand.MAIN, false)), Optional.empty(), Optional.of(occupancy)));
        }
        // Only the four occupancy kinds carry one.
        for (Kind kind : new Kind[] {Kind.PLACED, Kind.REMOVED}) {
            assertFalse(kind.occupancy());
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(kind, CHAIR, Optional.of(player), Optional.empty(),
                Optional.empty(), Optional.of(entered)));
        }
        // A seat index reaches 7; a bed index 3.
        var eighth = new FurnitureEventsContract.Occupancy(interaction, 7, Optional.empty());
        assertEquals(7, new Occurrence(Kind.SEATED, CHAIR, Optional.of(player), Optional.empty(), Optional.empty(), Optional.of(eighth))
            .occupancy().orElseThrow().spot());
        assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.BED_ENTERED, CHAIR, Optional.of(player), Optional.empty(),
            Optional.empty(), Optional.of(eighth)));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureEventsContract.Occupancy(interaction, -1, Optional.empty()));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureEventsContract.Occupancy(interaction, 8, Optional.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureEventsContract.Occupancy(null, 0, Optional.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureEventsContract.Occupancy(interaction, 0, null));
        assertThrows(NullPointerException.class, () -> new Occurrence(Kind.PLACED, CHAIR, Optional.of(player), Optional.empty(),
            Optional.empty(), null));
        // The 1.0.0 and 1.2.0 shapes are unchanged and carry no occupancy.
        assertTrue(new Occurrence(Kind.PLACED, CHAIR, Optional.of(player), Optional.empty()).occupancy().isEmpty());
        assertTrue(new Occurrence(Kind.STATE_CHANGED, CHAIR, Optional.of(player), Optional.empty(), Optional.of(
            new FurnitureEventsContract.StateChange(interaction, "chest:open", "chest:locked"))).occupancy().isEmpty());
        assertEquals(List.of("left", "damaged", "died", "moved", "quit", "furniture_gone", "morning"),
            java.util.Arrays.stream(FurnitureEventsContract.Release.values()).map(release -> release.name().toLowerCase()).toList());
    }

    @Test void aBedRequestIsAtMostOnceNamesABoundedBedAndOnlyARestedOneNamesWhereThePlayerLies() {
        assertTrue(AtMostOnceModuleContract.class.isAssignableFrom(FurnitureBedContract.class));
        assertFalse(ReadOnlyModuleContract.class.isAssignableFrom(FurnitureBedContract.class));
        assertEquals("theatron:furniture-beds", FurnitureBedContract.CAPABILITY.id());
        assertEquals("1.0.0", FurnitureBedContract.VERSION);
        assertEquals(4, FurnitureBedContract.MAX_BEDS);
        UUID player = UUID.randomUUID();
        assertEquals(player, new FurnitureBedContract.Request(player, CHAIR.instanceId(), ITEM, OptionalInt.empty()).playerId());
        assertEquals(3, new FurnitureBedContract.Request(player, CHAIR.instanceId(), ITEM, OptionalInt.of(3)).bed().getAsInt());
        for (int bed : new int[] {-1, FurnitureBedContract.MAX_BEDS}) {
            assertThrows(IllegalArgumentException.class, () -> new FurnitureBedContract.Request(player, CHAIR.instanceId(), ITEM,
                OptionalInt.of(bed)));
        }
        assertThrows(IllegalArgumentException.class, () -> new FurnitureBedContract.Request(player, CHAIR.instanceId(),
            new RuntimeResourceReference("theatron:quest", "theatron:bed"), OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureBedContract.Request(null, CHAIR.instanceId(), ITEM, OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureBedContract.Request(player, null, ITEM, OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureBedContract.Request(player, CHAIR.instanceId(), null, OptionalInt.empty()));
        assertThrows(NullPointerException.class, () -> new FurnitureBedContract.Request(player, CHAIR.instanceId(), ITEM, null));

        UUID interaction = UUID.randomUUID();
        var rested = new FurnitureBedContract.Rested(AbilityOutcome.APPLIED, Optional.of(CHAIR), OptionalInt.of(1), Optional.of(interaction),
            "lying");
        assertEquals(1, rested.bed().getAsInt());
        for (AbilityOutcome refusal : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.DENIED, AbilityOutcome.STALE,
            AbilityOutcome.CANCELLED, AbilityOutcome.FAILED}) {
            assertTrue(FurnitureBedContract.Rested.refused(refusal, "no").bed().isEmpty());
            assertThrows(IllegalArgumentException.class, () -> new FurnitureBedContract.Rested(refusal, Optional.of(CHAIR), OptionalInt.of(0),
                Optional.of(interaction), "no"));
        }
        assertThrows(IllegalArgumentException.class, () -> FurnitureBedContract.Rested.refused(AbilityOutcome.PARTIAL, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureBedContract.Rested.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureBedContract.Rested.refused(AbilityOutcome.APPLIED, "no"));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureBedContract.Rested(AbilityOutcome.APPLIED, Optional.of(CHAIR),
            OptionalInt.empty(), Optional.of(interaction), "lying"));
        assertThrows(IllegalArgumentException.class, () -> new FurnitureBedContract.Rested(AbilityOutcome.APPLIED, Optional.of(CHAIR),
            OptionalInt.of(4), Optional.of(interaction), "lying"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureBedContract.Rested.refused(AbilityOutcome.DENIED, "x".repeat(257)));
    }

    @Test void aStorageRequestIsAtMostOnceAndOnlyAnOpenedOneNamesItsViewInWholeRows() {
        assertTrue(AtMostOnceModuleContract.class.isAssignableFrom(FurnitureStorageContract.class));
        assertFalse(ReadOnlyModuleContract.class.isAssignableFrom(FurnitureStorageContract.class));
        assertEquals("theatron:furniture-storage", FurnitureStorageContract.CAPABILITY.id());
        assertEquals("1.0.0", FurnitureStorageContract.VERSION);
        assertEquals(54, FurnitureStorageContract.MAX_SLOTS);
        UUID player = UUID.randomUUID();
        assertEquals(player, new FurnitureStorageContract.Request(player, CHAIR.instanceId(), ITEM).playerId());
        assertThrows(IllegalArgumentException.class, () -> new FurnitureStorageContract.Request(player, CHAIR.instanceId(),
            new RuntimeResourceReference("theatron:quest", "theatron:chair")));
        assertThrows(NullPointerException.class, () -> new FurnitureStorageContract.Request(null, CHAIR.instanceId(), ITEM));
        assertThrows(NullPointerException.class, () -> new FurnitureStorageContract.Request(player, null, ITEM));
        assertThrows(NullPointerException.class, () -> new FurnitureStorageContract.Request(player, CHAIR.instanceId(), null));

        UUID interaction = UUID.randomUUID();
        var opened = new FurnitureStorageContract.Opened(AbilityOutcome.APPLIED, Optional.of(CHAIR), Optional.of(interaction),
            OptionalInt.of(27), OptionalInt.of(9), "opened");
        assertEquals(27, opened.slots().getAsInt());
        assertEquals(9, opened.accepts().getAsInt(), "a shrunk profile: the extra rows only give items back");
        for (AbilityOutcome refusal : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.DENIED, AbilityOutcome.STALE,
            AbilityOutcome.CANCELLED, AbilityOutcome.FAILED}) {
            assertTrue(FurnitureStorageContract.Opened.refused(refusal, "no").slots().isEmpty());
            assertThrows(IllegalArgumentException.class, () -> new FurnitureStorageContract.Opened(refusal, Optional.of(CHAIR),
                Optional.of(interaction), OptionalInt.of(9), OptionalInt.of(9), "no"));
        }
        assertThrows(IllegalArgumentException.class, () -> FurnitureStorageContract.Opened.refused(AbilityOutcome.PARTIAL, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureStorageContract.Opened.refused(AbilityOutcome.APPLIED, "no"));
        for (int[] invalid : new int[][] {{0, 0}, {10, 9}, {63, 9}, {27, 36}, {27, 10}, {27, -9}}) {
            assertThrows(IllegalArgumentException.class, () -> new FurnitureStorageContract.Opened(AbilityOutcome.APPLIED, Optional.of(CHAIR),
                Optional.of(interaction), OptionalInt.of(invalid[0]), OptionalInt.of(invalid[1]), "opened"), invalid[0] + "/" + invalid[1]);
        }
        assertThrows(IllegalArgumentException.class, () -> new FurnitureStorageContract.Opened(AbilityOutcome.APPLIED, Optional.of(CHAIR),
            Optional.of(interaction), OptionalInt.empty(), OptionalInt.empty(), "opened"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureStorageContract.Opened.refused(AbilityOutcome.DENIED, "x".repeat(257)));
    }

    @Test void anAdmissionRequestNamesAPlayerAnInstanceAndItsItemAndOnlyAnAppliedOneNamesWhatItAdmitted() {
        UUID player = UUID.randomUUID();
        var request = new FurnitureInteractionContract.Request(player, CHAIR.instanceId(), ITEM);
        assertEquals(player, request.playerId());
        assertThrows(IllegalArgumentException.class, () -> new FurnitureInteractionContract.Request(player, CHAIR.instanceId(),
            new RuntimeResourceReference("theatron:quest", "theatron:chair")));
        assertThrows(NullPointerException.class, () -> new FurnitureInteractionContract.Request(null, CHAIR.instanceId(), ITEM));
        assertThrows(NullPointerException.class, () -> new FurnitureInteractionContract.Request(player, null, ITEM));

        UUID interaction = UUID.randomUUID();
        var applied = new FurnitureInteractionContract.Admitted(AbilityOutcome.APPLIED, Optional.of(CHAIR), Optional.of(interaction), "admitted");
        assertEquals(Optional.of(interaction), applied.interactionId());
        for (AbilityOutcome refusal : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.DENIED, AbilityOutcome.STALE,
            AbilityOutcome.CANCELLED, AbilityOutcome.FAILED}) {
            assertEquals(refusal, FurnitureInteractionContract.Admitted.refused(refusal, "no").outcome());
            assertThrows(IllegalArgumentException.class, () -> new FurnitureInteractionContract.Admitted(refusal, Optional.of(CHAIR),
                Optional.of(interaction), "no"));
        }
        assertThrows(IllegalArgumentException.class, () -> new FurnitureInteractionContract.Admitted(AbilityOutcome.APPLIED,
            Optional.of(CHAIR), Optional.empty(), "half"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureInteractionContract.Admitted.refused(AbilityOutcome.APPLIED, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureInteractionContract.Admitted.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureInteractionContract.Admitted.refused(AbilityOutcome.PARTIAL, "no"));
        assertThrows(IllegalArgumentException.class, () -> FurnitureInteractionContract.Admitted.refused(AbilityOutcome.DENIED, "d".repeat(257)));
    }
}
