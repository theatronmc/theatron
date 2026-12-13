package com.apeyron.theatron.api.npc;

import com.google.gson.*;
import java.util.*;

/** Strict, side-effect-free wire parser; safe to run away from the server tick. */
public final class NpcDeploymentParser {
    private NpcDeploymentParser() {}

    public static NpcProvider.Deployment parse(JsonObject payload) {
        if (integer(payload, "schemaVersion") != 1 || !payload.has("replace")
            || !payload.get("replace").getAsBoolean()) throw new IllegalArgumentException("NPC runtime v1 replace payload required");
        JsonArray definitionsRaw = array(payload, "definitions", 500);
        JsonArray placementsRaw = array(payload, "placements", 2_000);
        Map<String, NpcProvider.Definition> definitions = new LinkedHashMap<>();
        for (JsonElement element : definitionsRaw) {
            JsonObject raw = object(element, "definition");
            String id = namespaced(string(raw, "id"), "definition id");
            if (integer(raw, "schemaVersion") != 2) throw new IllegalArgumentException("NPC Definition schemaVersion 2 required");
            JsonObject lifecycle = object(raw.get("lifecycle"), "lifecycle");
            JsonObject respawn = object(lifecycle.get("respawn"), "respawn");
            Map<String, NpcProvider.PropertyValue> properties = properties(object(raw.get("properties"), "properties"));
            NpcProvider.Definition definition = new NpcProvider.Definition(
                2, id, bounded(string(raw, "name"), 64, "name"),
                namespaced(string(raw, "entityType"), "entityType"), string(lifecycle, "mode"),
                lifecycle.has("ttlSeconds") ? Math.max(1, lifecycle.get("ttlSeconds").getAsLong()) : null,
                respawn.has("enabled") && respawn.get("enabled").getAsBoolean(),
                Math.max(1, respawn.has("delaySeconds") ? respawn.get("delaySeconds").getAsLong() : 30),
                Map.copyOf(properties), elements(array(raw, "traits", 64)),
                jsonMap(raw.getAsJsonObject("extensions"))
            );
            if (definitions.putIfAbsent(id, definition) != null) throw new IllegalArgumentException("Duplicate NPC definition " + id);
        }
        List<NpcProvider.Placement> placements = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        for (JsonElement element : placementsRaw) {
            JsonObject raw = object(element, "placement");
            String key = bounded(string(raw, "key"), 120, "placement key");
            String definitionKey = namespaced(string(raw, "definitionKey"), "definitionKey");
            if (!definitions.containsKey(definitionKey)) throw new IllegalArgumentException("Unknown definition " + definitionKey);
            if (!keys.add(key)) throw new IllegalArgumentException("Duplicate placement " + key);
            JsonObject position = object(raw.get("position"), "position");
            double nestedYaw = decimal(position, "yaw");
            double nestedPitch = decimal(position, "pitch");
            double flatYaw = raw.has("yaw") ? decimal(raw, "yaw") : nestedYaw;
            double flatPitch = raw.has("pitch") ? decimal(raw, "pitch") : nestedPitch;
            if (raw.has("yaw") && normalizeYaw(flatYaw) != normalizeYaw(nestedYaw))
                throw new IllegalArgumentException("flat yaw and nested position yaw must match");
            if (raw.has("pitch") && Double.compare(flatPitch, nestedPitch) != 0)
                throw new IllegalArgumentException("flat pitch and nested position pitch must match");
            double yaw = normalizeYaw(flatYaw);
            double pitch = flatPitch;
            if (pitch < -90 || pitch > 90) throw new IllegalArgumentException("pitch must be between -90 and 90 degrees");
            placements.add(new NpcProvider.Placement(
                key, definitionKey, bounded(string(raw, "worldKey"), 120, "worldKey"),
                new NpcProvider.Position(decimal(position, "x"), nullableDecimal(position, "y"), decimal(position, "z"),
                    (float) yaw, (float) pitch),
                raw.has("overrides") ? Map.copyOf(properties(object(raw.get("overrides"), "overrides"))) : Map.of()
            ));
        }
        if (payload.has("flows")) throw new IllegalArgumentException("NPC graphs must use qualified extension programs");
        return new NpcProvider.Deployment(List.copyOf(definitions.values()), List.copyOf(placements));
    }

    private static Map<String, NpcProvider.PropertyValue> properties(JsonObject raw) {
        Map<String, NpcProvider.PropertyValue> values = new LinkedHashMap<>();
        for (var entry : raw.entrySet()) {
            String key = namespaced(entry.getKey(), "property key");
            JsonObject value = object(entry.getValue(), "property value");
            String type = string(value, "type");
            values.put(key, new NpcProvider.PropertyValue(type, value.has("value") ? value.get("value").deepCopy() : JsonNull.INSTANCE));
        }
        return values;
    }
    private static List<JsonElement> elements(JsonArray array) {
        List<JsonElement> values = new ArrayList<>(); array.forEach(value -> values.add(value.deepCopy())); return List.copyOf(values);
    }
    private static Map<String, JsonElement> jsonMap(JsonObject raw) {
        if (raw == null) return Map.of();
        Map<String, JsonElement> values = new LinkedHashMap<>();
        raw.entrySet().forEach(entry -> values.put(namespaced(entry.getKey(), "extension key"), entry.getValue().deepCopy()));
        return Map.copyOf(values);
    }
    private static JsonArray array(JsonObject owner, String key, int max) {
        if (!owner.has(key) || !owner.get(key).isJsonArray()) throw new IllegalArgumentException(key + " must be an array");
        JsonArray value = owner.getAsJsonArray(key); if (value.size() > max) throw new IllegalArgumentException(key + " exceeds " + max); return value;
    }
    private static JsonObject object(JsonElement value, String label) {
        if (value == null || !value.isJsonObject()) throw new IllegalArgumentException(label + " must be an object"); return value.getAsJsonObject();
    }
    private static String string(JsonObject owner, String key) {
        if (!owner.has(key) || !owner.get(key).isJsonPrimitive()) throw new IllegalArgumentException(key + " must be a string"); return owner.get(key).getAsString();
    }
    private static int integer(JsonObject owner, String key) { return owner.has(key) ? owner.get(key).getAsInt() : -1; }
    private static double decimal(JsonObject owner, String key) {
        double value = owner.has(key) ? owner.get(key).getAsDouble() : Double.NaN;
        if (!Double.isFinite(value)) throw new IllegalArgumentException(key + " must be finite"); return value;
    }
    private static double normalizeYaw(double yaw) {
        double normalized = ((yaw + 180) % 360 + 360) % 360 - 180;
        return normalized == -0d ? 0d : normalized;
    }
    private static Double nullableDecimal(JsonObject owner, String key) {
        if (!owner.has(key) || owner.get(key).isJsonNull()) return null;
        return decimal(owner, key);
    }
    private static String namespaced(String value, String label) {
        if (!value.matches("[a-z0-9_.-]+:[a-z0-9_./-]+")) throw new IllegalArgumentException(label + " must be namespaced"); return value;
    }
    private static String bounded(String value, int max, String label) {
        if (value.isBlank() || value.length() > max) throw new IllegalArgumentException(label + " length is invalid"); return value;
    }
}
