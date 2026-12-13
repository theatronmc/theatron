package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class TypedStoryStateTest {
    @TempDir Path temporaryDirectory;

    @Test
    void serializesTypedMutationsAndPublishesOnlyAffectedDependencies() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(
                temporaryDirectory.resolve("typed.sqlite"), executor, () -> false);
            activate(state, List.of(
                integerVariable("story:kills", "player", 0, 0, 5),
                decimalVariable("story:tax", "server", "1.25", "0", "100", 2),
                enumVariable("story:gate", "server", "locked", "locked", "open")
            ));
            UUID ada = UUID.randomUUID();
            UUID bob = UUID.randomUUID();
            List<StoryState.CommittedChange> killChanges = new ArrayList<>();
            Registration subscription = state.subscribe(java.util.Set.of("story:kills"), killChanges::add);

            var first = state.mutate(mutation(ada, "story:kills", StoryState.MutationOperation.ADD,
                new StoryValues.IntegerValue(1), "kill-1"));
            var second = state.mutate(mutation(ada, "story:kills", StoryState.MutationOperation.ADD,
                new StoryValues.IntegerValue(1), "kill-2"));
            first.toCompletableFuture().get(5, TimeUnit.SECONDS);
            second.toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(new StoryValues.IntegerValue(2), state.valueFor(ada, "story:kills").orElseThrow().value());
            assertEquals(List.of(1L, 2L), killChanges.stream().map(StoryState.CommittedChange::revision).toList());

            state.mutate(mutation(ada, "story:tax", StoryState.MutationOperation.SET,
                new StoryValues.DecimalValue("2.5"), "tax-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(new StoryValues.DecimalValue("2.5"), state.valueFor(bob, "story:tax").orElseThrow().value());
            assertEquals(2, killChanges.size());
            subscription.close();

            Exception outOfRange = assertThrows(Exception.class, () -> state.mutate(mutation(
                ada, "story:kills", StoryState.MutationOperation.ADD,
                new StoryValues.IntegerValue(10), "kill-invalid"
            )).toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertInstanceOf(IllegalArgumentException.class, outOfRange.getCause());
            assertEquals(new StoryValues.IntegerValue(2), state.valueFor(ada, "story:kills").orElseThrow().value());

        }
    }

    @Test
    void decimalArithmeticOverflowCannotCommitOrClampTheExactBoundary() throws Exception {
        String maximum = "999999999999999999.99999999";
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(temporaryDirectory.resolve("decimal-boundary.sqlite"), executor, () -> false);
            try {
                activate(state, List.of(
                    decimalVariable("story:positive", "player", maximum, "-" + maximum, maximum, 8),
                    decimalVariable("story:negative", "player", "-" + maximum, "-" + maximum, maximum, 8)));
                UUID player = UUID.randomUUID();
                for (String sign : new String[]{"", "-"}) {
                    String key = sign.isEmpty() ? "story:positive" : "story:negative";
                    var before = state.valueFor(player, key).orElseThrow();
                    assertEquals(new StoryValues.DecimalValue(sign + maximum), before.value());
                    var error = assertThrows(java.util.concurrent.ExecutionException.class, () -> state.mutate(mutation(
                        player, key, StoryState.MutationOperation.ADD, new StoryValues.DecimalValue(sign + "0.00000001"), key + ":overflow"
                    )).toCompletableFuture().get(5, TimeUnit.SECONDS));
                    assertInstanceOf(IllegalArgumentException.class, error.getCause());
                    assertEquals(before, state.valueFor(player, key).orElseThrow());
                    state.mutate(mutation(player, key, StoryState.MutationOperation.SET, new StoryValues.DecimalValue("0"), key + ":valid"))
                        .toCompletableFuture().get(5, TimeUnit.SECONDS);
                    assertEquals(new StoryValues.DecimalValue("0"), state.valueFor(player, key).orElseThrow().value());
                }
            } finally { state.close(); }
        }
    }

    @Test
    void candidateDecimalInitialAndBoundsAreCheckedBeforeActivation() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(temporaryDirectory.resolve("invalid-decimal.sqlite"), executor, () -> false);
            try {
                for (String value : new String[]{"1000000000000000000", "-1000000000000000000", "0.000000001", "1e1000000000", "NaN"}) {
                    for (String field : new String[]{"initialValue", "min", "max"}) {
                        var row = decimalVariable("story:decimal", "player", "0", "-10", "10", 8);
                        var body = row.body();
                        if (field.equals("initialValue")) body.addProperty(field, value);
                        else body.getAsJsonObject("constraints").addProperty(field, value);
                        var invalid = new RuntimeResourceView(row.key(), row.kind(), 1, body, List.of(), List.of());
                        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
                            () -> new QuestVariableMaterializer(state).prepare(RuntimeMaterializationContext.local(), List.of(invalid)));
                        assertTrue(state.valueFor(UUID.randomUUID(), "story:decimal").isEmpty());
                    }
                }
            } finally { state.close(); }
        }
    }

    @Test
    void candidateIntegerParsingRejectsFractionalAndUnsafeValuesWithoutTruncation() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(temporaryDirectory.resolve("invalid-integer.sqlite"), executor, () -> false);
            try {
                for (String value : new String[]{"1.5", "9007199254740992", "-9007199254740992", "9223372036854775808"}) {
                    for (String field : new String[]{"initialValue", "min", "max"}) {
                        var row = integerVariable("story:integer", "player", 0, -10, 10);
                        var body = row.body();
                        var parsed = com.google.gson.JsonParser.parseString(value);
                        if (field.equals("initialValue")) body.add(field, parsed);
                        else body.getAsJsonObject("constraints").add(field, parsed);
                        var invalid = new RuntimeResourceView(row.key(), row.kind(), 1, body, List.of(), List.of());
                        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
                            () -> new QuestVariableMaterializer(state).prepare(RuntimeMaterializationContext.local(), List.of(invalid)));
                    }
                }
            } finally { state.close(); }
        }
    }

    private static StoryState.Mutation mutation(
        UUID playerId,
        String variableKey,
        StoryState.MutationOperation operation,
        StoryValues.Value operand,
        String causationId
    ) {
        return new StoryState.Mutation(
            playerId, variableKey, operation, operand, causationId);
    }

    private static void activate(StoryStateRuntime state, List<RuntimeResourceView> resources) throws Exception {
        var prepared = new QuestVariableMaterializer(state)
            .prepare(RuntimeMaterializationContext.local(), resources);
        prepared.apply();
        prepared.publish();
    }

    private static RuntimeResourceView integerVariable(
        String key, String scope, long initial, long min, long max
    ) {
        JsonObject body = base(key, "integer", scope);
        body.addProperty("initialValue", initial);
        JsonObject constraints = new JsonObject();
        constraints.addProperty("min", min);
        constraints.addProperty("max", max);
        body.add("constraints", constraints);
        return resource(key, body);
    }

    private static RuntimeResourceView decimalVariable(
        String key, String scope, String initial, String min, String max, int scale
    ) {
        JsonObject body = base(key, "decimal", scope);
        body.addProperty("initialValue", initial);
        JsonObject constraints = new JsonObject();
        constraints.addProperty("min", min);
        constraints.addProperty("max", max);
        constraints.addProperty("scale", scale);
        body.add("constraints", constraints);
        return resource(key, body);
    }

    private static RuntimeResourceView enumVariable(
        String key, String scope, String initial, String... values
    ) {
        JsonObject body = base(key, "enum", scope);
        body.addProperty("initialValue", initial);
        JsonArray entries = new JsonArray();
        for (String value : values) entries.add(value);
        JsonObject constraints = new JsonObject();
        constraints.add("values", entries);
        body.add("constraints", constraints);
        return resource(key, body);
    }

    private static JsonObject base(String key, String type, String scope) {
        JsonObject body = new JsonObject();
        body.addProperty("type", type);
        body.addProperty("scope", scope);
        body.addProperty("variableKey", key);
        body.addProperty("storyNamespace", "4e8c847b-c0f5-43e8-8662-09ce9aca80ab");
        return body;
    }

    private static RuntimeResourceView resource(String key, JsonObject body) {
        return new RuntimeResourceView(
            "direct:component/" + key, "variable", 1, body,
            List.of("story-state"), List.of());
    }

    private static final class TestExecutor implements AsyncExecutor, AutoCloseable {
        private final ExecutorService executor = Executors.newCachedThreadPool();

        @Override public void execute(Runnable task) { executor.execute(task); }

        @Override public void close() throws InterruptedException {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
