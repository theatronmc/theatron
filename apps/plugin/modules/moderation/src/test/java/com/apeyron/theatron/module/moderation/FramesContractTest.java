package com.apeyron.theatron.module.moderation;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class FramesContractTest {
    @Test
    void playerInventoryUsesTheSharedEquipField() {
        JsonObject equip = JsonParser.parseString("""
            {
              "hand": null,
              "offhand": null,
              "head": null,
              "chest": null,
              "legs": null,
              "feet": null
            }
            """).getAsJsonObject();

        JsonObject payload = JsonParser.parseString(Frames.playerInventory(
            "81f2ad29-c844-4d83-852f-c973c81ef04a",
            "a267f0ab-8343-4891-8a9b-30c54ec4be68",
            new JsonArray(),
            2,
            equip,
            true
        )).getAsJsonObject().getAsJsonObject("payload");

        assertEquals(equip, payload.getAsJsonObject("equip"));
    }
}
