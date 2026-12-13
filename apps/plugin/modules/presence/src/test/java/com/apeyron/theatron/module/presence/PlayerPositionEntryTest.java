package com.apeyron.theatron.module.presence;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PlayerPositionEntryTest {
    private static PlayerPositionEntry entry(String chestplate, boolean onGround) {
        return new PlayerPositionEntry(
            "Alex", "00000000-0000-0000-0000-000000000001", "world", 12, 64, -4, 90f,
            18.5, 20, 7, chestplate, "survival", 42, 19, 3, false, true, onGround, true, false);
    }

    @Test
    void carriesTheVerticalPositionAndGroundContactThePlacementPickerReads() {
        JsonObject json = entry(null, true).toJson();

        assertEquals(12, json.get("x").getAsInt());
        assertEquals(64, json.get("y").getAsInt());
        assertEquals(-4, json.get("z").getAsInt());
        assertEquals(90f, json.get("yaw").getAsFloat());
        assertTrue(json.get("onGround").getAsBoolean());
        assertFalse(entry(null, false).toJson().get("onGround").getAsBoolean());
    }

    @Test
    void keepsEveryFieldTheMapAndRosterAlreadyRead() {
        JsonObject json = entry("minecraft:diamond_chestplate", true).toJson();

        for (String key : new String[] {
            "name", "uuid", "world", "health", "maxHealth", "armor", "chestplate", "gamemode",
            "ping", "foodLevel", "xpLevel", "flying", "sneaking", "op", "muted" }) {
            assertTrue(json.has(key), key);
        }
        assertEquals("survival", json.get("gamemode").getAsString());
        assertFalse(entry(null, true).toJson().has("chestplate"), "no chestplate → field omitted, as before");
    }
}
