package com.apeyron.theatron.module.rules;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.LinkedHashMap;
import java.util.Map;

/** Complete typed desired settings carried by runtime settings resources. */
record DeployedRules(
    String difficulty,
    String defaultGameMode,
    Map<String, Object> gameRules,
    JsonObject operationalSettings
) {
    static DeployedRules fromJson(JsonObject payload) {
        Map<String, Object> rules = new LinkedHashMap<>();
        JsonObject object = payload.has("gameRules") && payload.get("gameRules").isJsonObject()
            ? payload.getAsJsonObject("gameRules") : new JsonObject();
        for (Map.Entry<String, JsonElement> entry : object.entrySet()) {
            JsonElement value = entry.getValue();
            if (!value.isJsonPrimitive()) continue;
            if (value.getAsJsonPrimitive().isBoolean()) rules.put(entry.getKey(), value.getAsBoolean());
            else if (value.getAsJsonPrimitive().isNumber()) {
                double number = value.getAsDouble();
                if (number == Math.rint(number) && number >= Integer.MIN_VALUE && number <= Integer.MAX_VALUE) {
                    rules.put(entry.getKey(), (int) number);
                }
            }
        }
        JsonObject operational = payload.has("operationalSettings")
            && payload.get("operationalSettings").isJsonObject()
            ? payload.getAsJsonObject("operationalSettings") : new JsonObject();
        return new DeployedRules(
            string(payload, "difficulty", null),
            string(payload, "defaultGameMode", null),
            Map.copyOf(rules),
            operational);
    }

    private static String string(JsonObject source, String key, String fallback) {
        try { return source.has(key) ? source.get(key).getAsString() : fallback; }
        catch (RuntimeException error) { return fallback; }
    }
}
