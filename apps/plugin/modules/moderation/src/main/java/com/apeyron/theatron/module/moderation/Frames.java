package com.apeyron.theatron.module.moderation;

import com.apeyron.theatron.api.GatewayFrameCodec;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

/** Module-local moderation wire projection; the kernel only routes opaque frames. */
final class Frames {
    private Frames() {}

    static boolean has(JsonObject value, String key) { return value.has(key) && !value.get(key).isJsonNull(); }
    static String string(JsonObject value, String key, String fallback) {
        JsonElement element = value.get(key);
        return element != null && element.isJsonPrimitive() ? element.getAsString() : fallback;
    }
    static boolean bool(JsonObject value, String key, boolean fallback) {
        JsonElement element = value.get(key);
        return element != null && element.isJsonPrimitive() ? element.getAsBoolean() : fallback;
    }
    static int integer(JsonObject value, String key, int fallback) {
        try { return has(value, key) ? value.get(key).getAsInt() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }
    static String playerModerateResult(String intentId, boolean ok, String error) {
        JsonObject out = new JsonObject();
        out.addProperty("intentId", intentId);
        out.addProperty("ok", ok);
        if (error != null) out.addProperty("error", error);
        return GatewayFrameCodec.encode("player.moderate.result", out);
    }
    static String playerInventory(
        String uuid, String requestId, JsonArray slots, int heldSlot, JsonObject equipment, boolean online
    ) {
        JsonObject out = new JsonObject();
        out.addProperty("uuid", uuid);
        out.addProperty("requestId", requestId);
        out.add("slots", slots);
        out.addProperty("heldSlot", heldSlot);
        out.add("equip", equipment);
        out.addProperty("online", online);
        return GatewayFrameCodec.encode("player.inventory", out);
    }
}
