package com.apeyron.theatron.api.content;

import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.api.value.Binary64Value;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldLocation;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Shared detached Item observation transport for native module dispatch and Extension events. */
public final class ItemObservation {
    public static final String TYPE_ID = "theatron:item-observation";
    private ItemObservation() {}

    public static JsonObject schema() {
        var schema = JsonParser.parseString("""
            {"root":"observation","nodes":[
              {"id":"observation","kind":"object","fields":[
                {"key":"sourceId","schema":"uuid","required":false},
                {"key":"slot","schema":"slot","required":false},
                {"key":"button","schema":"button","required":false},
                {"key":"air","schema":"location","required":false},
                {"key":"blockPosition","schema":"position","required":false},
                {"key":"blockMaterial","schema":"material","required":false},
                {"key":"entityId","schema":"uuid","required":false},
                {"key":"entityLocation","schema":"location","required":false}]},
              {"id":"slot","kind":"enum","values":["main-hand","off-hand","head","chest","legs","feet"]},
              {"id":"button","kind":"enum","values":["left","right"]},
              {"id":"material","kind":"string","maxLength":256}]}
            """).getAsJsonObject();
        schema.getAsJsonArray("nodes").addAll(WorldLocation.schema().getAsJsonArray("nodes"));
        schema.getAsJsonArray("nodes").addAll(BlockPosition.schema().getAsJsonArray("nodes"));
        return schema;
    }

    public static EventOccurrence event(ItemEventsContract.Occurrence occurrence) {
        var item = occurrence.item();
        var actionTarget = occurrence.target().filter(target -> target instanceof ItemEventsContract.Entity entity && entity.living())
            .map(target -> ((ItemEventsContract.Entity) target).entityId()).orElse(occurrence.playerId());
        var values = new HashMap<String, EntryValue>(Map.of(
            "theatron:item.action_target", new EntryValue.StringValue(actionTarget.toString()),
            "theatron:item.action_location", new EntryValue.StructuredValue(WorldLocation.TYPE_ID, occurrence.actionLocation().toJson()),
            "theatron:item.item", new EntryValue.ReferenceValue(item.item().kind(), item.item().key()),
            "theatron:item.amount", new EntryValue.IntegerValue(item.amount()),
            "theatron:item.material", new EntryValue.StringValue(item.material()),
            "theatron:item.deployment", new EntryValue.StringValue(item.deploymentId()),
            "theatron:item.details", new EntryValue.StructuredValue(TYPE_ID, encode(occurrence))));
        // Only HIT declares this output, and only HIT carries the value.
        occurrence.damage().ifPresent(damage -> values.put("theatron:item.damage",
            new EntryValue.StructuredValue(Binary64Value.TYPE_ID, new Binary64Value(damage).toJson())));
        return new EventOccurrence(occurrence.playerId(), "out", values);
    }

    private static JsonObject encode(ItemEventsContract.Occurrence occurrence) {
        var value = new JsonObject();
        occurrence.sourceId().ifPresent(id -> value.addProperty("sourceId", id.toString()));
        occurrence.slot().ifPresent(slot -> value.addProperty("slot", slot.name().toLowerCase(Locale.ROOT).replace('_', '-')));
        occurrence.button().ifPresent(button -> value.addProperty("button", button.name().toLowerCase(Locale.ROOT)));
        switch (occurrence.target().orElse(null)) {
            case ItemEventsContract.Air air -> value.add("air", air.origin().toJson());
            case ItemEventsContract.Block block -> {
                value.add("blockPosition", block.position().toJson()); value.addProperty("blockMaterial", block.material());
            }
            case ItemEventsContract.Entity entity -> {
                value.addProperty("entityId", entity.entityId().toString()); value.add("entityLocation", entity.location().toJson());
            }
            case null -> { /* No target was observed. */ }
        }
        return value;
    }
}
