package com.apeyron.theatron.module.quest;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.concurrent.CompletionStage;
import java.util.function.BiConsumer;
import java.util.function.BiFunction;

/**
 * The {@code story.variables.reset} Intent frame (ADR-0132). The handler only parses and enqueues:
 * the reset runs on the serialized Story writer, and exactly one {@code story.variables.reset.result}
 * frame answers every request that carries an intent id.
 */
final class StoryVariablesResetFrames {
    static final String REQUEST = "story.variables.reset";
    static final String RESULT = "story.variables.reset.result";
    private static final int MAX_INTENT_ID = 128;
    private static final int MAX_VARIABLE_KEY = 128;

    private final BiFunction<String, String, CompletionStage<StoryStateDatabase.ResetResult>> reset;
    private final BiConsumer<String, JsonObject> send;

    StoryVariablesResetFrames(
        BiFunction<String, String, CompletionStage<StoryStateDatabase.ResetResult>> reset,
        BiConsumer<String, JsonObject> send
    ) {
        this.reset = reset;
        this.send = send;
    }

    void handle(JsonObject payload) {
        String intentId = string(payload, "intentId");
        if (intentId == null || intentId.isBlank() || intentId.length() > MAX_INTENT_ID) return;
        JsonElement rawKey = payload.get("variableKey");
        String variableKey = null;
        if (rawKey != null && !rawKey.isJsonNull()) {
            variableKey = string(payload, "variableKey");
            if (variableKey == null || variableKey.isEmpty() || variableKey.length() > MAX_VARIABLE_KEY) {
                respond(intentId, StoryStateDatabase.ResetResult.refused(StoryStateDatabase.ResetError.UNKNOWN_VARIABLE));
                return;
            }
        }
        CompletionStage<StoryStateDatabase.ResetResult> operation;
        try {
            operation = reset.apply(intentId, variableKey);
        } catch (RuntimeException error) {
            respond(intentId, StoryStateDatabase.ResetResult.refused(classify(error)));
            return;
        }
        operation.whenComplete((result, error) -> respond(intentId, error != null
            ? StoryStateDatabase.ResetResult.refused(classify(error)) : result));
    }

    private void respond(String intentId, StoryStateDatabase.ResetResult result) {
        JsonObject frame = new JsonObject();
        frame.addProperty("intentId", intentId);
        frame.addProperty("ok", result.outcome() != null);
        if (result.outcome() != null) frame.add("outcome", result.outcome().toJson());
        else frame.addProperty("error", result.error().wire());
        send.accept(RESULT, frame);
    }

    /** A closed writer or a full queue means the store cannot take the reset now; anything else failed. */
    private static StoryStateDatabase.ResetError classify(Throwable error) {
        Throwable cause = error;
        while ((cause instanceof java.util.concurrent.CompletionException
            || cause instanceof java.util.concurrent.ExecutionException) && cause.getCause() != null) {
            cause = cause.getCause();
        }
        return cause instanceof java.util.concurrent.RejectedExecutionException
            || cause instanceof IllegalStateException
            ? StoryStateDatabase.ResetError.STORY_STATE_UNAVAILABLE : StoryStateDatabase.ResetError.FAILED;
    }

    private static String string(JsonObject payload, String key) {
        JsonElement value = payload.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
            ? value.getAsString() : null;
    }
}
