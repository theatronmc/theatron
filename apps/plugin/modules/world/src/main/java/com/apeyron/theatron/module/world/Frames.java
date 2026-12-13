package com.apeyron.theatron.module.world;

import com.google.gson.JsonObject;

final class Frames {
    private Frames() {}
    static boolean has(JsonObject source, String key) {
        return source != null && source.has(key) && !source.get(key).isJsonNull();
    }
    static String string(JsonObject source, String key, String fallback) {
        try { return source != null && source.has(key) && !source.get(key).isJsonNull()
            ? source.get(key).getAsString() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }
    static int integer(JsonObject source, String key, int fallback) {
        try { return source != null && source.has(key) && !source.get(key).isJsonNull()
            ? source.get(key).getAsInt() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }
    static boolean bool(JsonObject source, String key, boolean fallback) {
        try { return source != null && source.has(key) && !source.get(key).isJsonNull()
            ? source.get(key).getAsBoolean() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }
}
