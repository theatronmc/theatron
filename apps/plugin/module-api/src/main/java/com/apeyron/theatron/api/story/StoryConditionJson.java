package com.apeyron.theatron.api.story;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** One bounded JSON wire codec shared by Flow, Quest and Conversation runtimes. */
public final class StoryConditionJson {
    private StoryConditionJson() {}

    public static StoryValues.Condition parse(StoryValues story, UUID playerId, JsonObject raw) {
        return parse(story, playerId, raw, 1, new int[]{0});
    }

    private static StoryValues.Condition parse(StoryValues story, UUID playerId, JsonObject raw, int depth, int[] operands) {
        if (depth > 8 || raw == null) throw new IllegalArgumentException("Story condition exceeds its depth or is malformed");
        String op = string(raw, "op");
        if ("not".equals(op)) return new StoryValues.NotCondition(parse(story, playerId, object(raw, "condition"), depth + 1, operands));
        if ("and".equals(op) || "or".equals(op)) {
            JsonElement element = raw.get("conditions");
            if (element == null || !element.isJsonArray() || element.getAsJsonArray().isEmpty() || element.getAsJsonArray().size() > 64) {
                throw new IllegalArgumentException("Invalid Story condition list");
            }
            List<StoryValues.Condition> children = new ArrayList<>();
            element.getAsJsonArray().forEach(child -> children.add(parse(story, playerId, child.getAsJsonObject(), depth + 1, operands)));
            return "and".equals(op) ? new StoryValues.AndCondition(List.copyOf(children)) : new StoryValues.OrCondition(List.copyOf(children));
        }
        if ((operands[0] += 2) > 64) throw new IllegalArgumentException("Story condition exceeds its operand budget");
        JsonObject left = object(raw, "left");
        JsonObject right = object(raw, "right");
        StoryValues.ValueType type = type(story, playerId, left, right);
        return new StoryValues.ComparisonCondition(comparison(op), operand(left, type), operand(right, type));
    }

    private static StoryValues.ValueType type(StoryValues story, UUID playerId, JsonObject left, JsonObject right) {
        JsonObject reference = isReference(optional(left, "kind")) ? left
            : isReference(optional(right, "kind")) ? right : null;
        if (reference == null) throw new IllegalArgumentException("Story comparison requires a typed reference");
        return "variable".equals(optional(reference, "kind"))
            ? story.valueFor(playerId, string(reference, "variableKey")).orElseThrow().value().type()
            : story.externalValueType(string(reference, "externalKey")).orElseThrow();
    }
    private static boolean isReference(String kind) {
        return "variable".equals(kind) || "external".equals(kind);
    }
    private static StoryValues.Operand operand(JsonObject raw, StoryValues.ValueType type) {
        return switch (string(raw, "kind")) {
            case "variable" -> new StoryValues.VariableOperand(string(raw, "variableKey"));
            case "external" -> new StoryValues.ExternalOperand(string(raw, "externalKey"));
            case "literal" -> new StoryValues.LiteralOperand(value(type, raw.get("value")));
            default -> throw new IllegalArgumentException("Invalid Story operand");
        };
    }
    private static StoryValues.Value value(StoryValues.ValueType type, JsonElement raw) {
        if (raw == null || !raw.isJsonPrimitive()) throw new IllegalArgumentException("Story literal is required");
        return switch (type) {
            case BOOLEAN -> new StoryValues.BooleanValue(raw.getAsBoolean());
            case INTEGER -> new StoryValues.IntegerValue(raw.getAsLong());
            case DECIMAL -> new StoryValues.DecimalValue(raw.getAsString());
            case ENUM -> new StoryValues.EnumValue(raw.getAsString());
        };
    }
    private static StoryValues.Comparison comparison(String op) {
        return switch (op) {
            case "eq" -> StoryValues.Comparison.EQ; case "neq" -> StoryValues.Comparison.NEQ;
            case "gt" -> StoryValues.Comparison.GT; case "gte" -> StoryValues.Comparison.GTE;
            case "lt" -> StoryValues.Comparison.LT; case "lte" -> StoryValues.Comparison.LTE;
            default -> throw new IllegalArgumentException("Invalid Story comparison");
        };
    }
    private static JsonObject object(JsonObject raw, String key) {
        JsonElement value = raw.get(key); if (value == null || !value.isJsonObject()) throw new IllegalArgumentException("Story condition requires " + key); return value.getAsJsonObject();
    }
    private static String string(JsonObject raw, String key) { String value = optional(raw, key); if (value == null || value.isBlank()) throw new IllegalArgumentException("Story condition requires " + key); return value; }
    private static String optional(JsonObject raw, String key) { JsonElement value = raw.get(key); return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString() : null; }
}
