package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.world.WorldLocation;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.Map;

/** Detached event-time primitives. Absent values stay absent and fail only a branch that reads them. */
public final class GameplayEventData {
    public static final String TYPE_ID = "theatron:gameplay-event";
    private GameplayEventData() {}
    public static JsonObject schema() {
        var schema = WorldLocation.schema();
        schema.addProperty("root", "event");
        var nodes = schema.getAsJsonArray("nodes");
        for (var node : JsonParser.parseString("""
            [
              {"id":"event","kind":"object","fields":[
                {"key":"values","schema":"values","required":true},
                {"key":"location","schema":"location","required":false}]},
              {"id":"values","kind":"list","items":"field","maxItems":64},
              {"id":"field","kind":"object","fields":[
                {"key":"key","schema":"key","required":true},
                {"key":"type","schema":"type","required":true},
                {"key":"value","schema":"text","required":true}]},
              {"id":"key","kind":"string","maxLength":128},
              {"id":"type","kind":"enum","values":["boolean","integer","decimal","string"]},
              {"id":"text","kind":"string","maxLength":4096}
            ]
            """).getAsJsonArray()) nodes.add(node);
        return schema;
    }
    public static JsonObject capture(Map<String, ?> fields, WorldLocation location) {
        if (fields.size() > 64) throw new IllegalArgumentException("Too many captured event values");
        var values = new JsonArray();
        fields.forEach((key, value) -> {
            if (key == null || key.isBlank() || key.length() > 128 || value == null)
                throw new IllegalArgumentException("Invalid captured event value");
            String type = value instanceof Boolean ? "boolean" : value instanceof Byte || value instanceof Short || value instanceof Integer || value instanceof Long ? "integer" : value instanceof Number ? "decimal" : "string";
            if (!(value instanceof String || value instanceof Boolean || value instanceof Number))
                throw new IllegalArgumentException("Event values must be detached primitives");
            String text = value instanceof Number && type.equals("decimal")
                ? new java.math.BigDecimal(value.toString()).stripTrailingZeros().toPlainString() : value.toString();
            if (text.length() > 4096) throw new IllegalArgumentException("Event value exceeds its budget");
            var field = new JsonObject(); field.addProperty("key", key); field.addProperty("type", type); field.addProperty("value", text); values.add(field);
        });
        var result = new JsonObject(); result.add("values", values);
        if (location != null) result.add("location", location.toJson());
        return result;
    }
    public static String read(JsonObject event, String key, String type) {
        String result = null;
        for (var raw : event.getAsJsonArray("values")) {
            var field = raw.getAsJsonObject();
            if (!key.equals(field.get("key").getAsString())) continue;
            if (result != null || !(type.equals("text") || type.equals(field.get("type").getAsString())
                || type.equals("decimal") && field.get("type").getAsString().equals("integer")))
                throw new IllegalArgumentException("Event value type mismatch: " + key);
            result = field.get("value").getAsString();
        }
        if (result == null) throw new IllegalArgumentException("Event did not provide " + key);
        return result;
    }
}
