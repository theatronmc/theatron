package com.apeyron.theatron.api.runtime;

import com.google.gson.JsonElement;
import com.google.gson.JsonPrimitive;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class CanonicalJson {
    private CanonicalJson() {}

    public static String serialize(JsonElement element) {
        if (element == null || element.isJsonNull()) return "null";
        if (element.isJsonPrimitive()) return primitive(element.getAsJsonPrimitive());
        if (element.isJsonArray()) {
            List<String> values = new ArrayList<>();
            for (JsonElement child : element.getAsJsonArray()) values.add(serialize(child));
            return "[" + String.join(",", values) + "]";
        }
        TreeMap<String, JsonElement> sorted = new TreeMap<>();
        for (Map.Entry<String, JsonElement> entry : element.getAsJsonObject().entrySet()) {
            sorted.put(entry.getKey(), entry.getValue());
        }
        List<String> fields = new ArrayList<>();
        for (Map.Entry<String, JsonElement> entry : sorted.entrySet()) {
            fields.add(quote(entry.getKey()) + ":" + serialize(entry.getValue()));
        }
        return "{" + String.join(",", fields) + "}";
    }

    /** JSON.stringify-compatible strings; Gson additionally escapes U+2028/U+2029. */
    private static String quote(String value) {
        StringBuilder out = new StringBuilder(value.length() + 2).append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\b' -> out.append("\\b");
                case '\f' -> out.append("\\f");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> {
                    if (Character.isHighSurrogate(c) && i + 1 < value.length() && Character.isLowSurrogate(value.charAt(i + 1))) {
                        out.append(c).append(value.charAt(++i));
                    } else if (c < 32 || Character.isSurrogate(c)) {
                        out.append("\\u").append(Character.forDigit((c >>> 12) & 15, 16))
                            .append(Character.forDigit((c >>> 8) & 15, 16)).append(Character.forDigit((c >>> 4) & 15, 16))
                            .append(Character.forDigit(c & 15, 16));
                    } else out.append(c);
                }
            }
        }
        return out.append('"').toString();
    }

    private static String primitive(JsonPrimitive primitive) {
        if (primitive.isString()) return quote(primitive.getAsString());
        if (primitive.isBoolean()) return Boolean.toString(primitive.getAsBoolean());
        BigDecimal number = primitive.getAsBigDecimal().stripTrailingZeros();
        return number.signum() == 0 ? "0" : number.toPlainString();
    }
}
