package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeContractConstraints;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import org.bukkit.Material;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class ContentContractValues {
    private ContentContractValues() {}

    static final int MAX_JSON_NODES = 2_048;
    static final int MAX_JSON_DEPTH = 8;
    static void boundedJson(RuntimeResourceView resource, JsonElement value, String path)
        throws InvalidRuntimeResourceException {
        int[] nodes = {0};
        visit(resource, value, path, 0, nodes);
    }

    static void visit(RuntimeResourceView resource, JsonElement value, String path, int depth, int[] nodes)
        throws InvalidRuntimeResourceException {
        if (depth > MAX_JSON_DEPTH) throw invalid(resource, path, "JSON nesting limit exceeded");
        if (++nodes[0] > MAX_JSON_NODES) throw invalid(resource, path, "JSON node limit exceeded");
        if (value == null || value.isJsonNull()) return;
        if (value.isJsonPrimitive()) {
            JsonPrimitive primitive = value.getAsJsonPrimitive();
            if (primitive.isString() && primitive.getAsString().length() > 4_096) throw invalid(resource, path, "string is too long");
            if (primitive.isNumber() && !Double.isFinite(primitive.getAsDouble())) throw invalid(resource, path, "number is not finite");
            return;
        }
        if (value.isJsonArray()) {
            if (value.getAsJsonArray().size() > 256) throw invalid(resource, path, "array limit exceeded");
            int index = 0;
            for (JsonElement child : value.getAsJsonArray()) visit(resource, child, path + "[" + index++ + "]", depth + 1, nodes);
            return;
        }
        if (value.getAsJsonObject().size() > 256) throw invalid(resource, path, "object field limit exceeded");
        for (Map.Entry<String, JsonElement> entry : value.getAsJsonObject().entrySet()) {
            if (entry.getKey().length() > 128) throw invalid(resource, path, "object key is too long");
            visit(resource, entry.getValue(), path + "." + entry.getKey(), depth + 1, nodes);
        }
    }

    static void rejectUnknown(RuntimeResourceView resource, JsonObject object, String path, Set<String> allowed)
        throws InvalidRuntimeResourceException {
        for (String field : object.keySet()) {
            if (!allowed.contains(field)) throw invalid(resource, path + "." + field, "field is not supported");
        }
    }

    static JsonObject object(RuntimeResourceView resource, JsonObject source, String field, String path)
        throws InvalidRuntimeResourceException {
        return object(resource, source.get(field), path);
    }

    static JsonObject object(RuntimeResourceView resource, JsonElement value, String path)
        throws InvalidRuntimeResourceException {
        if (value == null || !value.isJsonObject()) throw invalid(resource, path, "object is required");
        return value.getAsJsonObject();
    }

    static JsonArray array(RuntimeResourceView resource, JsonObject source, String field, String path)
        throws InvalidRuntimeResourceException {
        return array(resource, source.get(field), path);
    }

    static JsonArray array(RuntimeResourceView resource, JsonElement value, String path)
        throws InvalidRuntimeResourceException {
        if (value == null || !value.isJsonArray()) throw invalid(resource, path, "array is required");
        return value.getAsJsonArray();
    }

    static String string(RuntimeResourceView resource, JsonObject source, String field, String path, int max)
        throws InvalidRuntimeResourceException {
        JsonElement value = source.get(field);
        if (!text(value, max) || value.getAsString().isBlank()) throw invalid(resource, path, "non-empty string is required");
        return value.getAsString();
    }

    static List<String> strings(RuntimeResourceView resource, JsonElement value, String path, int maxEntries, int maxLength)
        throws InvalidRuntimeResourceException {
        JsonArray array = array(resource, value, path);
        if (array.size() > maxEntries) throw invalid(resource, path, "string list limit exceeded");
        List<String> result = new ArrayList<>();
        for (int index = 0; index < array.size(); index++) {
            JsonElement entry = array.get(index);
            if (!text(entry, maxLength)) throw invalid(resource, path + "[" + index + "]", "string is not valid");
            result.add(entry.getAsString());
        }
        return List.copyOf(result);
    }

    static void namespacedStrings(RuntimeResourceView resource, JsonElement value, String path, int max)
        throws InvalidRuntimeResourceException {
        List<String> values = strings(resource, value, path, max, 128);
        for (int index = 0; index < values.size(); index++) namespaced(resource, path + "[" + index + "]", values.get(index));
    }

    static String namespaced(RuntimeResourceView resource, String path, String value)
        throws InvalidRuntimeResourceException {
        try {
            return RuntimeContractConstraints.requireNamespacedKey(value);
        } catch (IllegalArgumentException error) {
            throw invalid(resource, path, "namespaced key is not valid");
        }
    }

    static String presentationKey(RuntimeResourceView resource, String path, String value)
        throws InvalidRuntimeResourceException {
        try { return RuntimeContractConstraints.requirePresentationKey(value); }
        catch (IllegalArgumentException error) { throw invalid(resource, path, "presentation key is not valid"); }
    }

    static boolean namespacedValue(String value) {
        try {
            RuntimeContractConstraints.requireNamespacedKey(value);
            return true;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    static int integer(RuntimeResourceView resource, JsonObject source, String field, String path, int min, int max)
        throws InvalidRuntimeResourceException {
        return integer(resource, source.get(field), path, min, max);
    }

    static int integer(RuntimeResourceView resource, JsonElement value, String path, int min, int max)
        throws InvalidRuntimeResourceException {
        if (!integral(value)) throw invalid(resource, path, "integer is required");
        int number = value.getAsInt();
        if (number < min || number > max) throw invalid(resource, path, "integer is outside the supported range");
        return number;
    }

    static void optionalInteger(RuntimeResourceView resource, JsonObject source, String field, String path, int min, int max)
        throws InvalidRuntimeResourceException {
        if (source.has(field)) integer(resource, source, field, path, min, max);
    }

    static double decimal(RuntimeResourceView resource, JsonObject source, String field, String path, double min, double max)
        throws InvalidRuntimeResourceException {
        JsonElement value = source.get(field);
        if (!number(value)) throw invalid(resource, path, "number is required");
        double number = value.getAsDouble();
        if (number < min || number > max) throw invalid(resource, path, "number is outside the supported range");
        return number;
    }

    static void optionalDecimal(RuntimeResourceView resource, JsonObject source, String field, String path, double min, double max)
        throws InvalidRuntimeResourceException {
        if (source.has(field)) decimal(resource, source, field, path, min, max);
    }

    static boolean bool(RuntimeResourceView resource, JsonObject source, String field, String path)
        throws InvalidRuntimeResourceException {
        JsonElement value = source.get(field);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isBoolean()) {
            throw invalid(resource, path, "boolean is required");
        }
        return value.getAsBoolean();
    }

    static void oneOf(RuntimeResourceView resource, String value, String path, Set<String> allowed)
        throws InvalidRuntimeResourceException {
        if (!allowed.contains(value)) throw invalid(resource, path, "value is not supported: " + value);
    }

    static boolean text(JsonElement value, int max) {
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
            && value.getAsString().length() <= max;
    }

    static boolean stringArray(JsonElement value, int maxEntries, int maxLength) {
        if (value == null || !value.isJsonArray() || value.getAsJsonArray().size() > maxEntries) return false;
        for (JsonElement entry : value.getAsJsonArray()) if (!text(entry, maxLength)) return false;
        return true;
    }

    static boolean number(JsonElement value) {
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) return false;
        try {
            return Double.isFinite(value.getAsDouble());
        } catch (NumberFormatException ignored) {
            return false;
        }
    }

    static boolean finiteFloat(JsonElement value) {
        return number(value) && Float.isFinite(value.getAsFloat());
    }

    static boolean validItemMaterial(Material material) {
        return material != null && !material.isAir() && !material.isLegacy() && material.isItem();
    }

    static boolean integral(JsonElement value) {
        BigDecimal number = integralValue(value);
        return number != null
            && number.compareTo(BigDecimal.valueOf(Integer.MIN_VALUE)) >= 0
            && number.compareTo(BigDecimal.valueOf(Integer.MAX_VALUE)) <= 0;
    }

    static boolean integralNumber(JsonElement value) {
        BigDecimal number = integralValue(value);
        return number != null
            && number.compareTo(BigDecimal.valueOf(Long.MIN_VALUE)) >= 0
            && number.compareTo(BigDecimal.valueOf(Long.MAX_VALUE)) <= 0;
    }

    static boolean integralInRange(JsonElement value, long min, long max) {
        BigDecimal number = integralValue(value);
        return number != null
            && number.compareTo(BigDecimal.valueOf(min)) >= 0
            && number.compareTo(BigDecimal.valueOf(max)) <= 0;
    }

    static BigDecimal integralValue(JsonElement value) {
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) return null;
        try {
            BigDecimal number = value.getAsBigDecimal().stripTrailingZeros();
            return number.scale() <= 0 ? number : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    static boolean numberArray(JsonElement value, int maxEntries, long min, long max) {
        if (value == null || !value.isJsonArray() || value.getAsJsonArray().size() > maxEntries) return false;
        for (JsonElement entry : value.getAsJsonArray()) if (!integralInRange(entry, min, max)) return false;
        return true;
    }

    static InvalidRuntimeResourceException invalid(RuntimeResourceView resource, String path, String message) {
        return new InvalidRuntimeResourceException(resource.key() + " " + path + ": " + message);
    }}
