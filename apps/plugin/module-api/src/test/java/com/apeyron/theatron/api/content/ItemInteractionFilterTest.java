package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldLocation;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import java.util.Optional;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

final class ItemInteractionFilterTest {
    @Test void selectsPhysicalHandButtonAndTargetWithFailClosedConfiguration() {
        var player = UUID.randomUUID();
        var location = new WorldLocation(player, 0, 64, 0, 0, 0);
        var item = new ItemReadContract.Snapshot(new RuntimeResourceReference("theatron:item", "fixture:wand"),
            "minecraft:paper", 1, "deployment");
        var selected = ItemInteractionFilter.fromJson(JsonParser.parseString(
            "{\"hand\":\"off\",\"button\":\"left\",\"target\":\"entity\"}").getAsJsonObject());
        var defaults = ItemInteractionFilter.fromJson(new com.google.gson.JsonObject());
        for (var hand : java.util.List.of(ItemEventsContract.Slot.MAIN_HAND, ItemEventsContract.Slot.OFF_HAND)) {
            for (var button : ItemEventsContract.Button.values()) {
                var event = new ItemEventsContract.Occurrence(ItemEventsContract.Kind.INTERACT, player, item,
                    Optional.of(hand), Optional.of(button), Optional.of(new ItemEventsContract.Entity(player, location, true)), location);
                assertEquals(hand == ItemEventsContract.Slot.OFF_HAND && button == ItemEventsContract.Button.LEFT,
                    selected.matches(event));
                assertEquals(hand == ItemEventsContract.Slot.MAIN_HAND, defaults.matches(event));
                var air = new ItemEventsContract.Occurrence(event.kind(), player, item, event.slot(), event.button(),
                    Optional.of(new ItemEventsContract.Air(location)), location);
                assertFalse(selected.matches(air));
            }
        }
        for (String invalid : java.util.List.of("{\"hand\":\"both\"}", "{\"button\":null}",
            "{\"target\":1}", "{\"button\":\"LEFT\"}"))
            assertThrows(IllegalArgumentException.class,
                () -> ItemInteractionFilter.fromJson(JsonParser.parseString(invalid).getAsJsonObject()));
    }
}
