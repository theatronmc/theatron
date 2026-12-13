package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.LinkedHashMap;
import java.util.Map;

/** Exact typed values retained with a completed step; no Java serialization or class names. */
public final class InvocationOutcomeCodec {
    private InvocationOutcomeCodec() {}
    public static String encode(ExecutionOutcome.Completed outcome, Map<String, EntryValue> inputs) {
        var root = new JsonObject();
        root.addProperty("version", 1);
        root.addProperty("output", outcome.getOutput());
        root.add("values", values(outcome.getValues()));
        root.add("inputs", values(inputs));
        String encoded = CanonicalJson.serialize(root);
        if (encoded.length() > 2_200_000) throw new IllegalArgumentException("Invocation step outcome is too large");
        return encoded;
    }
    public static InvocationJournal.Admission.Replay decode(String encoded) {
        if (encoded == null || encoded.length() > 2_200_000) throw new IllegalArgumentException("Invalid Invocation step outcome");
        var root = JsonParser.parseString(encoded).getAsJsonObject();
        if (root.get("version").getAsInt() != 1 || root.size() != 4) throw new IllegalArgumentException("Invalid Invocation step version");
        var output = root.get("output");
        var replay = new InvocationJournal.Admission.Replay(new ExecutionOutcome.Completed(
            output.isJsonNull() ? null : output.getAsString(), values(root.getAsJsonObject("values"))), values(root.getAsJsonObject("inputs")));
        if (!encode(replay.getOutcome(), replay.getInputs()).equals(encoded)) throw new IllegalArgumentException("Noncanonical Invocation step outcome");
        return replay;
    }
    private static JsonObject values(Map<String, EntryValue> values) {
        // The SDK validates context keys and bounds when constructing the replay as well.
        if (values.size() > 64) throw new IllegalArgumentException("Too many Invocation step values");
        var result = new JsonObject();
        values.forEach((key, value) -> {
            var row = new JsonObject();
            switch (value) {
                case EntryValue.BooleanValue v -> { row.addProperty("type", "boolean"); row.addProperty("value", v.getValue()); }
                case EntryValue.IntegerValue v -> { row.addProperty("type", "integer"); row.addProperty("value", v.getValue()); }
                case EntryValue.DecimalValue v -> { row.addProperty("type", "decimal"); row.addProperty("value", v.getValue()); }
                case EntryValue.StringValue v -> { row.addProperty("type", "string"); row.addProperty("value", v.getValue()); }
                case EntryValue.ReferenceValue v -> { row.addProperty("type", "reference"); row.addProperty("kind", v.getKind()); row.addProperty("key", v.getKey()); }
                case EntryValue.StructuredValue v -> { row.addProperty("type", "structured"); row.addProperty("typeId", v.getTypeId()); row.add("value", v.getValue()); }
            }
            result.add(key, row);
        });
        return result;
    }
    private static Map<String, EntryValue> values(JsonObject values) {
        if (values.size() > 64) throw new IllegalArgumentException("Too many Invocation step values");
        Map<String, EntryValue> result = new LinkedHashMap<>();
        values.entrySet().forEach(entry -> {
            var row = entry.getValue().getAsJsonObject();
            EntryValue value = switch (row.get("type").getAsString()) {
                case "boolean" -> new EntryValue.BooleanValue(row.get("value").getAsBoolean());
                case "integer" -> new EntryValue.IntegerValue(row.get("value").getAsBigDecimal().longValueExact());
                case "decimal" -> new EntryValue.DecimalValue(row.get("value").getAsString());
                case "string" -> new EntryValue.StringValue(row.get("value").getAsString());
                case "reference" -> new EntryValue.ReferenceValue(row.get("kind").getAsString(), row.get("key").getAsString());
                case "structured" -> new EntryValue.StructuredValue(row.get("typeId").getAsString(), row.get("value"));
                default -> throw new IllegalArgumentException("Unknown Invocation step value type");
            };
            result.put(entry.getKey(), value);
        });
        return Map.copyOf(result);
    }
}
