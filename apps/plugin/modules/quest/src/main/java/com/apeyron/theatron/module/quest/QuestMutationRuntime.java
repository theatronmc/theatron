package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.quest.QuestMutationContract;
import com.apeyron.theatron.api.quest.QuestReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.BiPredicate;

/** Reuses the single Story writer and retains Quest causation receipts beyond transient history pruning. */
final class QuestMutationRuntime implements QuestMutationContract, AutoCloseable {
    private final StoryStateRuntime story;
    private final MainThread main;
    private final BooleanSupplier serverThread;
    private final BiPredicate<UUID, String> writable;
    private boolean active = true;
    QuestMutationRuntime(StoryStateRuntime story, MainThread main, BooleanSupplier serverThread, BiPredicate<UUID, String> writable) {
        this.story = story; this.main = main; this.serverThread = serverThread; this.writable = writable;
    }
    @Override public EffectOperation<Boolean> submit(Request request) {
        if (!active || !serverThread.getAsBoolean()) throw new IllegalStateException("Quest writes require the active server thread");
        if (!QuestReadContract.QUEST_KIND.equals(request.quest().kind())) throw new IllegalArgumentException("Quest reference required");
        var completion = story.completion(request.playerId(), request.quest().key()).orElseThrow(() -> new IllegalArgumentException("Quest completion is not committed"));
        if (!completion.occurrence().occurrenceId().equals(request.completionId())) throw new IllegalArgumentException("Quest completion differs from the request");
        var action = completion.plan().actions().stream().filter(candidate -> candidate.key().equals(request.actionKey()) && candidate.nodeType().equals("action.variable-set"))
            .findFirst().orElseThrow(() -> new IllegalArgumentException("Story change is not declared by the completion"));
        var config = JsonParser.parseString(action.serializedConfig()).getAsJsonObject();
        String key = config.get("variableKey").getAsString();
        requireReference(request.variable(), key);
        JsonElement raw = config.get("value");
        String source = raw != null && raw.isJsonObject() && "story-variable".equals(raw.getAsJsonObject().get("kind").getAsString())
            ? raw.getAsJsonObject().get("variableKey").getAsString() : null;
        if (source == null && request.source() != null) throw new IllegalArgumentException("Unexpected Quest source variable");
        if (source != null) requireReference(request.source(), source);
        String cause = cause(completion.plan().planId(), request.completionId(), action.key());
        var result = new CompletableFuture<Boolean>();
        story.recordedQuestMutation(completion, cause).whenComplete((recorded, error) -> {
            try {
            if (error != null) { result.completeExceptionally(error); return; }
            if (Boolean.TRUE.equals(recorded)) { result.complete(true); return; }
            var program = QuestCompletionProgram.read(completion.plan());
            String hash = program.program().publishedGraph().get("graphSha256").getAsString();
            story.completionContext(completion, hash, null).whenComplete((values, contextError) -> {
                if (contextError != null || values == null) { result.completeExceptionally(contextError != null ? contextError : new IllegalStateException("Quest context is unavailable")); return; }
                try { main.execute(() -> {
                    try {
                        if (!writable.test(request.playerId(), key)) throw new IllegalStateException("Quest progress is not unlocked");
                        var type = story.valueFor(request.playerId(), key).orElseThrow().value().type();
                        var operand = operand(raw, source, request.playerId(), type, values);
                        var operation = StoryState.MutationOperation.valueOf(config.get("operation").getAsString().toUpperCase(java.util.Locale.ROOT));
                        story.mutate(new StoryState.Mutation(request.playerId(), key, operation, operand, cause))
                            .whenComplete((committed, failure) -> { if (failure != null) result.completeExceptionally(failure); else result.complete(true); });
                    } catch (RuntimeException failure) { result.completeExceptionally(failure); }
                }); } catch (RuntimeException failure) { result.completeExceptionally(failure); }
            });
            } catch (RuntimeException failure) { result.completeExceptionally(failure); }
        });
        return new EffectOperation<>(UUID.randomUUID(), result.minimalCompletionStage());
    }
    private StoryValues.Value operand(JsonElement raw, String source, UUID player, StoryValues.ValueType type, Map<String, EntryValue> context) {
        if (source != null) return story.valueFor(player, source).orElseThrow().value();
        if (raw.isJsonObject()) {
            var ref = raw.getAsJsonObject(); String kind = ref.get("kind").getAsString();
            if (kind.equals("literal")) raw = ref.get("value");
            else {
                String key = (kind.equals("event") ? "event." : "") + ref.get("key").getAsString();
                String mapped = switch (key) {
                    case "player", "player.name" -> "player_name";
                    case "player_uuid", "player.uuid" -> "player_uuid";
                    case "world" -> "world_name";
                    case "event.questKey", "quest_key" -> "key";
                    case "completion_occurrence" -> "completion";
                    case "x", "y", "z" -> key;
                    default -> throw new IllegalArgumentException("Unavailable Quest context value");
                };
                raw = new com.google.gson.JsonPrimitive(((EntryValue.StringValue) context.get("theatron:quest." + mapped)).getValue());
            }
        }
        return switch (type) {
            case BOOLEAN -> new StoryValues.BooleanValue(raw.getAsBoolean());
            case INTEGER -> new StoryValues.IntegerValue(raw.getAsLong());
            case DECIMAL -> new StoryValues.DecimalValue(raw.getAsString());
            case ENUM -> new StoryValues.EnumValue(raw.getAsString());
        };
    }
    private static void requireReference(RuntimeResourceReference reference, String key) {
        if (reference == null || !reference.kind().equals("theatron:variable") || !reference.key().equals(key)) throw new IllegalArgumentException("Quest variable reference differs from its committed change");
    }
    private static String cause(String plan, String occurrence, String action) {
        var values = new com.google.gson.JsonArray(); values.add(plan); values.add(occurrence); values.add(action);
        try { return "quest-completion:" + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
            com.apeyron.theatron.api.runtime.CanonicalJson.serialize(values).getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    @Override public void close() { active = false; }
}
