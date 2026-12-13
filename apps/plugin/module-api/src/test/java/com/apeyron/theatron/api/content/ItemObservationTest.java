package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import com.apeyron.theatron.api.value.Binary64Value;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

final class ItemObservationTest {
    private static final UUID PLAYER = UUID.fromString("123e4567-e89b-42d3-a456-426614174001");
    private static final UUID SOURCE = UUID.fromString("123e4567-e89b-42d3-a456-426614174002");

    @Test void actionLocationPreservesExplicitCapturedPositionWithoutDerivingItFromTarget() {
        var snapshot = new ItemReadContract.Snapshot(new RuntimeResourceReference("theatron:item", "fixture:wand"),
            "minecraft:paper", 1, "deployment-b");
        var captured = new WorldLocation(PLAYER, -9.25, 64.75, 20.125, 90, -45);
        var occurrence = new ItemEventsContract.Occurrence(ItemEventsContract.Kind.PLACE, PLAYER, snapshot,
            Optional.empty(), Optional.empty(),
            Optional.of(new ItemEventsContract.Block(new BlockPosition(PLAYER, -10, 64, 20), "minecraft:stone")), captured);
        var value = assertInstanceOf(EntryValue.StructuredValue.class,
            ItemObservation.event(occurrence).getValues().get("theatron:item.action_location"));
        assertEquals(WorldLocation.TYPE_ID, value.getTypeId());
        assertEquals(JsonParser.parseString("""
            {"worldId":"123e4567-e89b-42d3-a456-426614174001","x":"-9.25","y":"64.75","z":"20.125","yaw":"90.0","pitch":"-45.0"}
            """), value.getValue());
    }

    @Test void actionTargetUsesCapturedLivingIdentityOrActorWithoutLiveResolution() {
        var snapshot = new ItemReadContract.Snapshot(new RuntimeResourceReference("theatron:item", "fixture:wand"),
            "minecraft:paper", 1, "deployment-b");
        var location = new WorldLocation(PLAYER, 0, 64, 0, 0, 0);
        var targets = List.of(Optional.<ItemEventsContract.Target>empty(),
            Optional.<ItemEventsContract.Target>of(new ItemEventsContract.Air(location)),
            Optional.<ItemEventsContract.Target>of(new ItemEventsContract.Block(new BlockPosition(PLAYER, 0, 64, 0), "minecraft:stone")),
            Optional.<ItemEventsContract.Target>of(new ItemEventsContract.Entity(SOURCE, location, false)),
            Optional.<ItemEventsContract.Target>of(new ItemEventsContract.Entity(SOURCE, location, true)));
        var expected = List.of(PLAYER, PLAYER, PLAYER, PLAYER, SOURCE);
        for (int index = 0; index < targets.size(); index++) {
            var occurrence = new ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, PLAYER, snapshot,
                Optional.empty(), Optional.empty(), targets.get(index), location, Optional.empty(), OptionalDouble.of(1));
            assertEquals(new EntryValue.StringValue(expected.get(index).toString()),
                ItemObservation.event(occurrence).getValues().get("theatron:item.action_target"));
        }
    }

    @Test void exactlyHitsCarryExactFinitePositiveDealtDamage() {
        var snapshot = new ItemReadContract.Snapshot(new RuntimeResourceReference("theatron:item", "fixture:wand"),
            "minecraft:paper", 1, "deployment-b");
        var location = new WorldLocation(PLAYER, 0, 64, 0, 0, 0);
        double dealt = Math.nextUp(3.5);
        var hit = new ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, PLAYER, snapshot,
            Optional.empty(), Optional.empty(), Optional.empty(), location, Optional.of(SOURCE), OptionalDouble.of(dealt));
        assertEquals(new EntryValue.StructuredValue(Binary64Value.TYPE_ID, new Binary64Value(dealt).toJson()),
            ItemObservation.event(hit).getValues().get("theatron:item.damage"));
        // The details payload stays unchanged: damage is its own typed output, not a new details field.
        assertFalse(((EntryValue.StructuredValue) ItemObservation.event(hit).getValues().get("theatron:item.details"))
            .getValue().getAsJsonObject().has("damage"));
        for (double invalid : new double[]{0, -0.0, -1, Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, PLAYER,
                snapshot, Optional.empty(), Optional.empty(), Optional.empty(), location, Optional.empty(), OptionalDouble.of(invalid)));
        assertThrows(IllegalArgumentException.class, () -> new ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, PLAYER,
            snapshot, Optional.empty(), Optional.empty(), Optional.empty(), location));
        for (var kind : ItemEventsContract.Kind.values()) {
            if (kind == ItemEventsContract.Kind.HIT) continue;
            var button = kind == ItemEventsContract.Kind.INTERACT ? Optional.of(ItemEventsContract.Button.LEFT) : Optional.<ItemEventsContract.Button>empty();
            assertThrows(IllegalArgumentException.class, () -> new ItemEventsContract.Occurrence(kind, PLAYER, snapshot,
                Optional.empty(), button, Optional.empty(), location, Optional.empty(), OptionalDouble.of(1)), kind.name());
            var other = new ItemEventsContract.Occurrence(kind, PLAYER, snapshot, Optional.empty(), button, Optional.empty(), location);
            assertFalse(ItemObservation.event(other).getValues().containsKey("theatron:item.damage"), kind.name());
        }
    }

    @Test void absentAirAndEntityTargetsKeepDetachedExactValuesAndFreshSchemas() {
        var snapshot = new ItemReadContract.Snapshot(new RuntimeResourceReference("theatron:item", "fixture:wand"),
            "minecraft:paper", 1, "deployment-b");
        var location = new WorldLocation(PLAYER, -0.0, 64.25, 1.0, 90, -45);
        var targets = List.of(Optional.<ItemEventsContract.Target>empty(),
            Optional.<ItemEventsContract.Target>of(new ItemEventsContract.Air(location)),
            Optional.<ItemEventsContract.Target>of(new ItemEventsContract.Entity(SOURCE, location, true)));
        var coordinates = """
            {"worldId":"123e4567-e89b-42d3-a456-426614174001","x":"-0.0","y":"64.25","z":"1.0","yaw":"90.0","pitch":"-45.0"}
            """;
        var expected = List.of("{}", "{\"air\":" + coordinates + "}",
            "{\"entityId\":\"123e4567-e89b-42d3-a456-426614174002\",\"entityLocation\":" + coordinates + "}");
        for (int index = 0; index < targets.size(); index++) {
            var source = new ItemEventsContract.Occurrence(ItemEventsContract.Kind.HIT, PLAYER, snapshot,
                Optional.empty(), Optional.empty(), targets.get(index), location, Optional.empty(), OptionalDouble.of(1));
            var details =(EntryValue.StructuredValue) ItemObservation.event(source).getValues().get("theatron:item.details");
            assertEquals(JsonParser.parseString(expected.get(index)), details.getValue());
            details.getValue().getAsJsonObject().addProperty("injected", true);
            assertEquals(JsonParser.parseString(expected.get(index)), details.getValue());
        }
        var schema = ItemObservation.schema(); schema.remove("nodes");
        assertTrue(ItemObservation.schema().has("nodes"));
    }

    @Test void preservesExactNativeObservationWithoutLiveHandles() {
        var snapshot = new ItemReadContract.Snapshot(new RuntimeResourceReference("theatron:item", "fixture:wand"),
            "minecraft:paper", 2, "deployment-a");
        var source = new ItemEventsContract.Occurrence(ItemEventsContract.Kind.INTERACT, PLAYER, snapshot,
            Optional.of(ItemEventsContract.Slot.MAIN_HAND), Optional.of(ItemEventsContract.Button.RIGHT),
            Optional.of(new ItemEventsContract.Block(new BlockPosition(PLAYER, -10, 64, 20), "minecraft:stone")),
            new WorldLocation(PLAYER, -9.5, 64.5, 20.5, 0, 0), Optional.of(SOURCE));
        var event = ItemObservation.event(source);
        assertEquals(PLAYER, event.getPlayerId()); assertEquals("out", event.getOutput());
        assertEquals(Set.of("theatron:item.item", "theatron:item.amount", "theatron:item.material",
            "theatron:item.deployment", "theatron:item.details", "theatron:item.action_target",
            "theatron:item.action_location"), event.getValues().keySet());
        assertEquals(new EntryValue.ReferenceValue("theatron:item", "fixture:wand"), event.getValues().get("theatron:item.item"));
        assertEquals(new EntryValue.IntegerValue(2), event.getValues().get("theatron:item.amount"));
        assertEquals(new EntryValue.StringValue("minecraft:paper"), event.getValues().get("theatron:item.material"));
        assertEquals(new EntryValue.StringValue("deployment-a"), event.getValues().get("theatron:item.deployment"));
        var details = assertInstanceOf(EntryValue.StructuredValue.class, event.getValues().get("theatron:item.details"));
        assertEquals("theatron:item-observation", details.getTypeId());
        assertEquals(JsonParser.parseString("""
            {"sourceId":"123e4567-e89b-42d3-a456-426614174002","slot":"main-hand","button":"right",
             "blockPosition":{"worldId":"123e4567-e89b-42d3-a456-426614174001","x":-10,"y":64,"z":20},"blockMaterial":"minecraft:stone"}
            """), details.getValue());
    }
}
