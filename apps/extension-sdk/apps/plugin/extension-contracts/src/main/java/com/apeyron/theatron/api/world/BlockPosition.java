package com.apeyron.theatron.api.world;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Immutable world-local block coordinates; no loaded-world or Bukkit handle escapes. */
public record BlockPosition(UUID worldId, int x, int y, int z) {
    public static final String TYPE_ID = "theatron:block-position";
    private static final String SCHEMA = """
        {"root":"position","nodes":[
          {"id":"position","kind":"object","fields":[
            {"key":"worldId","schema":"world","required":true},
            {"key":"x","schema":"coordinate","required":true},
            {"key":"y","schema":"coordinate","required":true},
            {"key":"z","schema":"coordinate","required":true}]},
          {"id":"world","kind":"string","maxLength":36},
          {"id":"coordinate","kind":"integer","minimum":-2147483648,"maximum":2147483647}]}
        """;
    public BlockPosition { Objects.requireNonNull(worldId, "worldId"); }
    /** Shared portable shape; callers own the returned tree. */
    public static JsonObject schema() { return JsonParser.parseString(SCHEMA).getAsJsonObject(); }
    /** Strict module-owned decoding: no numeric truncation or abbreviated UUID expansion. */
    public static BlockPosition fromJson(JsonObject value) {
        Objects.requireNonNull(value, "value");
        if (!value.keySet().equals(Set.of("worldId", "x", "y", "z")))
            throw new IllegalArgumentException("Block position requires exactly worldId, x, y and z");
        var world = value.get("worldId");
        if (!world.isJsonPrimitive() || !world.getAsJsonPrimitive().isString())
            throw new IllegalArgumentException("Block position worldId must be a UUID string");
        var id = UUID.fromString(world.getAsString());
        if (!id.toString().equals(world.getAsString()))
            throw new IllegalArgumentException("Block position worldId must use canonical UUID spelling");
        return new BlockPosition(id, coordinate(value, "x"), coordinate(value, "y"), coordinate(value, "z"));
    }
    private static int coordinate(JsonObject value, String field) {
        var number = value.get(field);
        if (!number.isJsonPrimitive() || !number.getAsJsonPrimitive().isNumber())
            throw new IllegalArgumentException("Block position coordinate must be a number: " + field);
        try { return number.getAsBigDecimal().intValueExact(); }
        catch (ArithmeticException | NumberFormatException invalid) {
            throw new IllegalArgumentException("Block position coordinate must be an int32: " + field, invalid);
        }
    }
    public JsonObject toJson() {
        var value = new JsonObject();
        value.addProperty("worldId", worldId.toString());
        value.addProperty("x", x); value.addProperty("y", y); value.addProperty("z", z);
        return value;
    }
}
