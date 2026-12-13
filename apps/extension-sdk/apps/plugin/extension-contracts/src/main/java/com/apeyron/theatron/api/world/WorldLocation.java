package com.apeyron.theatron.api.world;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Exact JVM location values as decimal strings, without a Bukkit world or entity handle. */
public record WorldLocation(UUID worldId, double x, double y, double z, float yaw, float pitch) {
    public static final String TYPE_ID = "theatron:location";
    private static final String SCHEMA = """
        {"root":"location","nodes":[
          {"id":"location","kind":"object","fields":[
            {"key":"worldId","schema":"uuid","required":true},
            {"key":"x","schema":"number","required":true},
            {"key":"y","schema":"number","required":true},
            {"key":"z","schema":"number","required":true},
            {"key":"yaw","schema":"number","required":true},
            {"key":"pitch","schema":"number","required":true}]},
          {"id":"uuid","kind":"string","maxLength":36},
          {"id":"number","kind":"string","maxLength":64}]}
        """;
    public WorldLocation {
        Objects.requireNonNull(worldId);
        if (!Double.isFinite(x) || !Double.isFinite(y) || !Double.isFinite(z)
            || !Float.isFinite(yaw) || !Float.isFinite(pitch)) throw new IllegalArgumentException("Location must be finite");
    }
    public static JsonObject schema() { return JsonParser.parseString(SCHEMA).getAsJsonObject(); }
    public JsonObject toJson() {
        var value = new JsonObject(); value.addProperty("worldId", worldId.toString());
        value.addProperty("x", Double.toString(x)); value.addProperty("y", Double.toString(y)); value.addProperty("z", Double.toString(z));
        value.addProperty("yaw", Float.toString(yaw)); value.addProperty("pitch", Float.toString(pitch)); return value;
    }
    public static WorldLocation fromJson(JsonObject value) {
        if (!value.keySet().equals(Set.of("worldId", "x", "y", "z", "yaw", "pitch"))) throw new IllegalArgumentException("Invalid location fields");
        var id = UUID.fromString(string(value, "worldId"));
        if (!id.toString().equals(string(value, "worldId"))) throw new IllegalArgumentException("Canonical world UUID required");
        return new WorldLocation(id, number(value, "x"), number(value, "y"), number(value, "z"), (float) number(value, "yaw"), (float) number(value, "pitch"));
    }
    private static String string(JsonObject value, String key) {
        var raw = value.get(key);
        if (raw == null || !raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isString() || raw.getAsString().length() > 64)
            throw new IllegalArgumentException("Location requires bounded strings");
        return raw.getAsString();
    }
    private static double number(JsonObject value, String key) {
        String raw = string(value, key);
        if (!raw.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")) throw new IllegalArgumentException("Decimal location value required");
        return Double.parseDouble(raw);
    }
}
