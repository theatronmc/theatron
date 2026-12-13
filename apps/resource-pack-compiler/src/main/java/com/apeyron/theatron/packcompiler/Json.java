package com.apeyron.theatron.packcompiler;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.util.TreeMap;

/** How the compiler reads and writes JSON: pack files as one line and a newline, its input and `result.json` through Gson. */
final class Json {
    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();

    private Json() {}

    static String write(Object value) {
        return GSON.toJson(value);
    }

    static <T> T read(String text, Class<T> type) {
        return GSON.fromJson(text, type);
    }

    /** Throws when `bytes` are not JSON. */
    static JsonElement parse(byte[] bytes) {
        return JsonParser.parseString(new String(bytes, StandardCharsets.UTF_8));
    }

    /** Throws when `bytes` hold no JSON object. */
    static JsonObject object(byte[] bytes) {
        return parse(bytes).getAsJsonObject();
    }

    /** The JSON object `bytes` hold, or null when they hold none. */
    static JsonObject objectOrNull(byte[] bytes) {
        try {
            JsonElement element = parse(bytes);
            return element.isJsonObject() ? element.getAsJsonObject() : null;
        } catch (RuntimeException malformed) {
            return null;
        }
    }

    /** The numbers of the array `field`, or three times `absent` when `object` has none. */
    static double[] vector(JsonObject object, String field, double absent) {
        if (!object.has(field)) return new double[] {absent, absent, absent};
        JsonArray values = object.getAsJsonArray(field);
        double[] result = new double[values.size()];
        for (int index = 0; index < result.length; index++) result[index] = values.get(index).getAsDouble();
        return result;
    }

    static byte[] bytes(JsonElement value) {
        return (value.toString() + "\n").getBytes(StandardCharsets.UTF_8);
    }

    /** Sorted keys, no whitespace, one trailing newline: the same value always gives the same bytes. */
    static byte[] canonical(JsonElement value) {
        return bytes(sorted(value));
    }

    private static JsonElement sorted(JsonElement value) {
        if (value.isJsonArray()) {
            JsonArray array = new JsonArray();
            value.getAsJsonArray().forEach(element -> array.add(sorted(element)));
            return array;
        }
        if (!value.isJsonObject()) return value;
        JsonObject object = new JsonObject();
        new TreeMap<>(value.getAsJsonObject().asMap()).forEach((key, element) -> object.add(key, sorted(element)));
        return object;
    }
}
