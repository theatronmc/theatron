package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryConditionJson;
import com.apeyron.theatron.api.story.StoryValues;
import com.google.gson.JsonObject;

import java.util.UUID;

final class QuestConditionEvaluator {
    private QuestConditionEvaluator() {}
    static boolean evaluate(StoryValues story, UUID playerId, JsonObject raw) {
        return story.evaluate(playerId, StoryConditionJson.parse(story, playerId, raw));
    }

    static boolean evaluateWithoutExternalReads(StoryValues story, UUID playerId, JsonObject raw) {
        StoryValues safe = new StoryValues() {
            @Override public java.util.Optional<ValueSnapshot> valueFor(UUID subject, String variableKey) {
                return story.valueFor(subject, variableKey);
            }
            @Override public java.util.Optional<ValueType> externalValueType(String externalKey) {
                return story.externalValueType(externalKey);
            }
            @Override public Value externalValue(UUID subject, String externalKey) {
                return switch (externalValueType(externalKey).orElseThrow()) {
                    case BOOLEAN -> new BooleanValue(false);
                    case INTEGER -> new IntegerValue(0);
                    case DECIMAL -> new DecimalValue("0");
                    case ENUM -> throw new IllegalStateException("External enum values are not supported");
                };
            }
        };
        return evaluate(safe, playerId, raw);
    }

    static boolean evaluateWithValue(StoryValues story, UUID playerId, JsonObject raw,
                                     String variableKey, StoryValues.Value value) {
        StoryValues overlay = new StoryValues() {
            @Override public java.util.Optional<ValueSnapshot> valueFor(UUID subject, String requestedKey) {
                if (variableKey.equals(requestedKey)) {
                    long revision = story.valueFor(subject, requestedKey).map(ValueSnapshot::revision).orElse(0L);
                    return java.util.Optional.of(new ValueSnapshot(value, revision));
                }
                return story.valueFor(subject, requestedKey);
            }
            @Override public java.util.Optional<ValueType> externalValueType(String externalKey) {
                return story.externalValueType(externalKey);
            }
            @Override public Value externalValue(UUID subject, String externalKey) {
                return story.externalValue(subject, externalKey);
            }
        };
        return evaluate(overlay, playerId, raw);
    }
}
