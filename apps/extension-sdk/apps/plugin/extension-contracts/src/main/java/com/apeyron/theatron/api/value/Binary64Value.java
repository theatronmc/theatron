package com.apeyron.theatron.api.value;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.Set;

/** Finite binary64 transport, preserving every double bit including signed zero. */
public record Binary64Value(double value) {
    public static final String TYPE_ID = "theatron:binary64";

    public Binary64Value {
        if (!Double.isFinite(value)) throw new IllegalArgumentException("Binary64 value must be finite");
    }

    public static JsonObject schema() {
        return JsonParser.parseString("""
            {"root":"binary64","nodes":[
              {"id":"binary64","kind":"object","fields":[{"key":"value","schema":"number","required":true}]},
              {"id":"number","kind":"string","maxLength":32}]}
            """).getAsJsonObject();
    }

    public JsonObject toJson() {
        var result = new JsonObject();
        result.addProperty("value", Double.toString(value));
        return result;
    }

    public static Binary64Value fromJson(JsonObject json) {
        if (json == null || !json.keySet().equals(Set.of("value")))
            throw new IllegalArgumentException("Invalid binary64 fields");
        var raw = json.get("value");
        if (!raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isString())
            throw new IllegalArgumentException("Binary64 requires a canonical string");
        String text = raw.getAsString();
        if (text.isEmpty() || text.length() > 32)
            throw new IllegalArgumentException("Binary64 string exceeds its bounds");
        double value = Double.parseDouble(text);
        if (!Double.isFinite(value) || !Double.toString(value).equals(text))
            throw new IllegalArgumentException("Canonical finite binary64 required");
        return new Binary64Value(value);
    }
}
