package com.apeyron.theatron.module.regions;

import com.google.gson.JsonObject;

/** Defensive JSON readers local to the Regions wire/materialization boundary. */
final class Frames {
    private Frames() {}

    static boolean has(JsonObject source, String key) {
        return source != null && source.has(key) && !source.get(key).isJsonNull();
    }

    static String string(JsonObject source, String key, String fallback) {
        try { return has(source, key) ? source.get(key).getAsString() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }

    static int integer(JsonObject source, String key, int fallback) {
        try { return has(source, key) ? source.get(key).getAsInt() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }

    static double number(JsonObject source, String key, double fallback) {
        try { return has(source, key) ? source.get(key).getAsDouble() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }

    static boolean bool(JsonObject source, String key, boolean fallback) {
        try { return has(source, key) ? source.get(key).getAsBoolean() : fallback; }
        catch (RuntimeException ignored) { return fallback; }
    }

    static Boolean optionalBool(JsonObject source, String key) {
        return has(source, key) ? bool(source, key, false) : null;
    }
}
