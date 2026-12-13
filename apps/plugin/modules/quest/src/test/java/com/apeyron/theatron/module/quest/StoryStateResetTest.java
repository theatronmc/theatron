package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryValues;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** ADR-0132: operator-initiated Story State reset against a real SQLite store. */
final class StoryStateResetTest {
    private static final String NAMESPACE = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
    private static final String FLAG = "story:flag";
    private static final String COUNT = "story:count";
    private static final String WORLD = "story:world";

    @TempDir Path temporaryDirectory;

    @Test
    void singleResetClearsEverySubjectOfOneVariableAndRestartsItsRevision() throws Exception {
        Path database = temporaryDirectory.resolve("single.sqlite");
        UUID alice = UUID.randomUUID();
        UUID bob = UUID.randomUUID();
        UUID carol = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            List<StoryState.CommittedChange> changes = new CopyOnWriteArrayList<>();
            story.subscribe(Set.of(FLAG, COUNT, WORLD), changes::add);
            set(story, alice, FLAG, true, "alice-flag");
            set(story, bob, FLAG, true, "bob-flag");
            set(story, carol, FLAG, true, "carol-flag-on");
            set(story, carol, FLAG, false, "carol-flag-off"); // stored, but equal to the initial value
            add(story, alice, COUNT, 2, "alice-count");
            add(story, null, WORLD, 3, "world-count");
            changes.clear();

            var result = story.reset("intent-single", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertNull(result.error());
            assertEquals(new StoryStateDatabase.ResetOutcome(NAMESPACE, FLAG, 3, 0), result.outcome());
            for (UUID player : List.of(alice, bob, carol)) {
                assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(false), 0),
                    story.valueFor(player, FLAG).orElseThrow());
            }
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.IntegerValue(2), 1), story.valueFor(alice, COUNT).orElseThrow());
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.IntegerValue(3), 1), story.valueFor(null, WORLD).orElseThrow());
            assertEquals(Set.of(
                    new StoryState.CommittedChange(alice, FLAG, new StoryValues.BooleanValue(false), 0, new StoryValues.BooleanValue(true)),
                    new StoryState.CommittedChange(bob, FLAG, new StoryValues.BooleanValue(false), 0, new StoryValues.BooleanValue(true))),
                Set.copyOf(changes), "only entries whose value actually changed are published");
            assertEquals(2, changes.size());

            var next = story.mutate(new StoryState.Mutation(alice, FLAG, StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "alice-flag-after")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, next.revision());
            story.close();

            StoryStateRuntime restarted = activated(database, executor);
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(false), 0), restarted.valueFor(bob, FLAG).orElseThrow());
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.IntegerValue(2), 1), restarted.valueFor(alice, COUNT).orElseThrow());
            assertEquals(3, count(database, "SELECT COUNT(*) FROM story_state_reset_archive WHERE kind='value'"));
            assertEquals(0, count(database, "SELECT COUNT(*) FROM story_value_quarantine"));
            restarted.close();
        }
    }

    @Test
    void serverScopedValuesPublishAnUnattributedChange() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(temporaryDirectory.resolve("server.sqlite"), executor);
            List<StoryState.CommittedChange> changes = new CopyOnWriteArrayList<>();
            story.subscribe(Set.of("*"), changes::add);
            add(story, null, WORLD, 4, "world");
            changes.clear();

            var result = story.reset("intent-world", WORLD).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(1, result.outcome().clearedValues());
            assertEquals(List.of(new StoryState.CommittedChange(null, WORLD, new StoryValues.IntegerValue(0), 0,
                new StoryValues.IntegerValue(4))), changes);
            story.close();
        }
    }

    @Test
    void replayingAPreResetCausationDoesNotRestoreTheOldValue() throws Exception {
        Path database = temporaryDirectory.resolve("replay.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            add(story, player, COUNT, 1, "kill:1");
            add(story, player, COUNT, 1, "kill:2");
            add(story, player, COUNT, 1, "kill:3");
            assertEquals(new StoryValues.IntegerValue(3), story.valueFor(player, COUNT).orElseThrow().value());

            story.reset("intent-replay", COUNT).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var replay = story.mutate(new StoryState.Mutation(player, COUNT, StoryState.MutationOperation.ADD,
                new StoryValues.IntegerValue(1), "kill:3")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertFalse(replay.replayed(), "the pre-reset receipt is gone, so the causation is a fresh write");
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.IntegerValue(1), 1), story.valueFor(player, COUNT).orElseThrow());
            story.close();
            StoryStateRuntime restarted = activated(database, executor);
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.IntegerValue(1), 1), restarted.valueFor(player, COUNT).orElseThrow());
            restarted.close();
        }
    }

    @Test
    void globalResetClearsEveryVariableOfTheNamespaceOnly() throws Exception {
        Path database = temporaryDirectory.resolve("global.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime other = new StoryStateRuntime(database, executor, () -> false);
            String otherNamespace = "0f0c1c1e-2d3a-4b5c-8d9e-aaaaaaaaaaaa";
            other.activate(other.prepareActivation(otherNamespace, definitions()));
            set(other, player, FLAG, true, "other-namespace");
            other.close();

            StoryStateRuntime story = activated(database, executor);
            set(story, player, FLAG, true, "flag");
            add(story, player, COUNT, 5, "count");
            add(story, null, WORLD, 1, "world");

            var result = story.reset("intent-global", null).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(new StoryStateDatabase.ResetOutcome(NAMESPACE, null, 3, 0), result.outcome());
            assertEquals(0, story.valueFor(player, FLAG).orElseThrow().revision());
            assertEquals(0, story.valueFor(player, COUNT).orElseThrow().revision());
            assertEquals(0, story.valueFor(null, WORLD).orElseThrow().revision());
            assertEquals(0, count(database, "SELECT COUNT(*) FROM story_mutations WHERE story_namespace='" + NAMESPACE + "'"));
            assertEquals(1, count(database, "SELECT COUNT(*) FROM story_values WHERE story_namespace='" + otherNamespace + "'"));
            assertEquals(1, count(database, "SELECT COUNT(*) FROM story_mutations WHERE story_namespace='" + otherNamespace + "'"));
            story.close();
        }
    }

    @Test
    void repeatedResetIdReturnsTheStoredResultAndChangesNothing() throws Exception {
        Path database = temporaryDirectory.resolve("idempotent.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            set(story, player, FLAG, true, "before");
            var first = story.reset("intent-once", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS);
            set(story, player, FLAG, true, "after");
            List<StoryState.CommittedChange> changes = new CopyOnWriteArrayList<>();
            story.subscribe(Set.of(FLAG), changes::add);

            var repeated = story.reset("intent-once", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertTrue(repeated.replayed());
            assertEquals(first.outcome(), repeated.outcome());
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(true), 1), story.valueFor(player, FLAG).orElseThrow());
            assertTrue(changes.isEmpty());
            var otherKey = story.reset("intent-once", COUNT).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(first.outcome(), otherKey.outcome(), "an intent id names one reset, whatever the retry carries");
            assertEquals(1, count(database, "SELECT COUNT(*) FROM story_values"));
            story.close();
        }
    }

    @Test
    void archiveKeepsTwentyAndTheIdempotencyLedgerAHundredResetsPerNamespace() throws Exception {
        Path database = temporaryDirectory.resolve("archive.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            for (int index = 0; index < 105; index++) {
                set(story, player, FLAG, true, "set-" + index);
                story.reset("intent-" + index, FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS);
            }
            assertEquals(StoryStateDatabase.RESET_ARCHIVE_RETENTION,
                count(database, "SELECT COUNT(DISTINCT reset_id) FROM story_state_reset_archive"));
            assertEquals(0, count(database, "SELECT COUNT(*) FROM story_state_reset_archive WHERE reset_id IN ('intent-0','intent-84')"));
            assertEquals(1, count(database, "SELECT COUNT(*) FROM story_state_reset_archive WHERE reset_id='intent-104'"));
            assertEquals(StoryStateDatabase.RESET_RECORD_RETENTION, count(database, "SELECT COUNT(*) FROM story_state_resets"));
            assertTrue(story.reset("intent-104", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS).replayed());
            assertFalse(story.reset("intent-0", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS).replayed(),
                "an id older than the idempotency window runs again");
            assertEquals(1, count(database, """
                SELECT COUNT(*) FROM story_state_reset_archive WHERE reset_id='intent-104'
                  AND json_extract(row_json,'$.booleanValue')=1 AND json_extract(row_json,'$.revision')=1
                """));
            story.close();
        }
    }

    @Test
    void resetValuesAreNotRestoredByRollbackNorByReaddingTheKey() throws Exception {
        Path database = temporaryDirectory.resolve("not-quarantine.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            set(story, player, FLAG, true, "before-reset");
            story.reset("intent-rollback", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS);

            // A RESET-policy candidate quarantines the key, then is discarded: rollback restores quarantine.
            var previous = story.currentActivation();
            Map<String, StoryVariableDefinition> candidate = new java.util.HashMap<>(definitions());
            candidate.put(FLAG, booleanDefinition(FLAG, true, StoryVariableDefinition.EvolutionPolicy.RESET));
            var prepared = story.prepareActivation(NAMESPACE, candidate);
            assertEquals(Set.of(FLAG), prepared.resetKeys());
            story.rollbackPersistence(previous, prepared);
            story.activate(story.rollbackActivation(NAMESPACE, definitions()));
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(false), 0), story.valueFor(player, FLAG).orElseThrow());

            // Removing the key and publishing it again restores what the quarantine holds.
            Map<String, StoryVariableDefinition> withoutFlag = new java.util.HashMap<>(definitions());
            withoutFlag.remove(FLAG);
            story.activate(story.prepareActivation(NAMESPACE, withoutFlag));
            story.activate(story.prepareActivation(NAMESPACE, definitions()));
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(false), 0), story.valueFor(player, FLAG).orElseThrow());
            assertEquals(0, count(database, "SELECT COUNT(*) FROM story_values"));
            assertEquals(1, count(database, "SELECT COUNT(*) FROM story_state_reset_archive"));
            story.close();
        }
    }

    @Test
    void refusesUnknownVariablesAndAMissingActiveNamespace() throws Exception {
        Path database = temporaryDirectory.resolve("refusals.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime inactive = new StoryStateRuntime(database, executor, () -> false);
            assertEquals(StoryStateDatabase.ResetError.NO_ACTIVE_NAMESPACE,
                inactive.reset("intent-inactive", null).toCompletableFuture().get(5, TimeUnit.SECONDS).error());
            inactive.close();

            StoryStateRuntime story = activated(database, executor);
            set(story, player, FLAG, true, "kept");
            assertEquals(StoryStateDatabase.ResetError.UNKNOWN_VARIABLE,
                story.reset("intent-unknown", "story:never_published").toCompletableFuture().get(5, TimeUnit.SECONDS).error());
            Map<String, StoryVariableDefinition> withoutCount = new java.util.HashMap<>(definitions());
            withoutCount.remove(COUNT);
            story.activate(story.prepareActivation(NAMESPACE, withoutCount));
            assertEquals(StoryStateDatabase.ResetError.UNKNOWN_VARIABLE,
                story.reset("intent-removed", COUNT).toCompletableFuture().get(5, TimeUnit.SECONDS).error());
            assertEquals(new StoryValues.BooleanValue(true), story.valueFor(player, FLAG).orElseThrow().value());
            assertEquals(0, count(database, "SELECT COUNT(*) FROM story_state_resets"));

            var retried = story.reset("intent-unknown", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, retried.outcome().clearedValues(), "a refusal is not recorded as the intent's result");
            story.close();
        }
    }

    @Test
    void activationPreparedBeforeAResetDoesNotPublishTheResetRows() throws Exception {
        Path database = temporaryDirectory.resolve("prepare-reset-activate.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            add(story, player, COUNT, 3, "count-before");
            set(story, player, FLAG, true, "flag-before");
            add(story, null, WORLD, 2, "world-before");

            var single = story.prepareActivation(NAMESPACE, definitions());
            story.reset("intent-prepared-single", COUNT).toCompletableFuture().get(5, TimeUnit.SECONDS);
            add(story, player, COUNT, 1, "count-after-reset");
            story.activate(single);

            assertEquals(new StoryState.ValueSnapshot(new StoryValues.IntegerValue(1), 1), story.valueFor(player, COUNT).orElseThrow(),
                "the stale revision-3 row does not outrank the post-reset write");
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(true), 1), story.valueFor(player, FLAG).orElseThrow());

            var global = story.prepareActivation(NAMESPACE, definitions());
            story.reset("intent-prepared-global", null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.activate(global);
            assertEquals(0, story.valueFor(player, FLAG).orElseThrow().revision());
            assertEquals(0, story.valueFor(player, COUNT).orElseThrow().revision());
            assertEquals(0, story.valueFor(null, WORLD).orElseThrow().revision());
            story.close();
        }
    }

    @Test
    void resetResolvesTheActiveNamespaceOnTheWriter() throws Exception {
        Path database = temporaryDirectory.resolve("namespace-on-writer.sqlite");
        String next = "0f0c1c1e-2d3a-4b5c-8d9e-bbbbbbbbbbbb";
        UUID player = UUID.randomUUID();
        var held = new java.util.concurrent.atomic.AtomicBoolean();
        var tasks = new java.util.concurrent.LinkedBlockingDeque<Runnable>();
        AsyncExecutor executor = task -> { if (held.get()) tasks.add(task); else task.run(); };
        StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
        story.activate(story.prepareActivation(NAMESPACE, definitions()));
        set(story, player, FLAG, true, "old-namespace");

        held.set(true);
        var reset = story.reset("intent-switch", FLAG).toCompletableFuture();
        held.set(false);
        story.activate(story.prepareActivation(next, definitions()));
        tasks.remove().run();

        assertEquals(next, reset.get(5, TimeUnit.SECONDS).outcome().storyNamespace());
        assertEquals(1, count(database, "SELECT COUNT(*) FROM story_values WHERE story_namespace='" + NAMESPACE + "'"),
            "the namespace that stopped being active is not wiped");
        story.close();
    }

    @Test
    void aBusyStoreRefusesTheResetWithoutDisablingStoryWrites() throws Exception {
        Path database = temporaryDirectory.resolve("busy.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = activated(database, executor);
            set(story, player, FLAG, true, "before-busy");
            StoryStateDatabase.ResetResult refused;
            try (var lock = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var statement = lock.createStatement()) {
                statement.execute("BEGIN EXCLUSIVE");
                refused = story.reset("intent-busy", FLAG).toCompletableFuture().get(15, TimeUnit.SECONDS);
                statement.execute("ROLLBACK");
            }
            assertEquals(StoryStateDatabase.ResetError.STORY_STATE_UNAVAILABLE, refused.error());
            assertEquals(new StoryValues.BooleanValue(true), story.valueFor(player, FLAG).orElseThrow().value());
            set(story, player, FLAG, false, "after-busy"); // would throw if writes were latched off
            assertEquals(1, story.reset("intent-busy", FLAG).toCompletableFuture().get(5, TimeUnit.SECONDS).outcome().clearedValues());
            story.close();
        }
    }

    @Test
    void frameHandlerEnqueuesWithoutDatabaseWorkOnTheCallingThreadAndAnswersOnce() throws Exception {
        Path database = temporaryDirectory.resolve("frame.sqlite");
        UUID player = UUID.randomUUID();
        Thread caller = Thread.currentThread();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> Thread.currentThread() == caller);
            // Activation is prepared off the caller thread, as the materializer does.
            story.activate(CompletableFuture.supplyAsync(() -> {
                try { return story.prepareActivation(NAMESPACE, definitions()); }
                catch (Exception error) { throw new IllegalStateException(error); }
            }).get(5, TimeUnit.SECONDS));
            story.mutate(new StoryState.Mutation(player, FLAG, StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "frame-flag")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            List<JsonObject> frames = new CopyOnWriteArrayList<>();
            var handler = new StoryVariablesResetFrames(story::reset, (type, payload) -> {
                assertEquals(StoryVariablesResetFrames.RESULT, type);
                frames.add(payload);
            });

            handler.handle(payload("intent-frame", FLAG));
            await(() -> frames.size() == 1);

            JsonObject result = frames.getFirst();
            assertEquals("intent-frame", result.get("intentId").getAsString());
            assertTrue(result.get("ok").getAsBoolean(), result.toString());
            JsonObject outcome = result.getAsJsonObject("outcome");
            assertEquals(NAMESPACE, outcome.get("storyNamespace").getAsString());
            assertEquals(FLAG, outcome.get("variableKey").getAsString());
            assertEquals(1, outcome.get("clearedValues").getAsInt());
            assertEquals(0, outcome.get("clearedCompletions").getAsInt());
            assertFalse(result.has("error"));

            handler.handle(payload("intent-frame-global", null));
            await(() -> frames.size() == 2);
            assertTrue(frames.get(1).getAsJsonObject("outcome").get("variableKey").isJsonNull());

            handler.handle(payload("intent-frame-unknown", "story:never_published"));
            await(() -> frames.size() == 3);
            assertFalse(frames.get(2).get("ok").getAsBoolean());
            assertEquals("unknown_variable", frames.get(2).get("error").getAsString());
            assertFalse(frames.get(2).has("outcome"));

            JsonObject malformed = new JsonObject();
            malformed.addProperty("intentId", "intent-frame-malformed");
            malformed.addProperty("variableKey", 42);
            handler.handle(malformed);
            await(() -> frames.size() == 4);
            assertEquals("unknown_variable", frames.get(3).get("error").getAsString());

            handler.handle(new JsonObject()); // no intent id: nothing to settle
            story.close();
            handler.handle(payload("intent-frame-closed", FLAG));
            await(() -> frames.size() == 5);
            assertEquals("story_state_unavailable", frames.get(4).get("error").getAsString());
        }
    }

    private static JsonObject payload(String intentId, String variableKey) {
        JsonObject payload = new JsonObject();
        payload.addProperty("intentId", intentId);
        if (variableKey != null) payload.addProperty("variableKey", variableKey);
        return payload;
    }

    private static StoryStateRuntime activated(Path database, AsyncExecutor executor) throws Exception {
        StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
        story.activate(story.prepareActivation(NAMESPACE, definitions()));
        return story;
    }

    private static Map<String, StoryVariableDefinition> definitions() {
        return Map.of(
            FLAG, booleanDefinition(FLAG, false, StoryVariableDefinition.EvolutionPolicy.NONE),
            COUNT, new StoryVariableDefinition(COUNT, StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER,
                new StoryValues.IntegerValue(0), 0L, 100L, null, null, null, Set.of(),
                StoryVariableDefinition.EvolutionPolicy.NONE, null),
            WORLD, new StoryVariableDefinition(WORLD, StoryValues.ValueType.INTEGER, StoryValues.Scope.SERVER,
                new StoryValues.IntegerValue(0), 0L, 100L, null, null, null, Set.of(),
                StoryVariableDefinition.EvolutionPolicy.NONE, null));
    }

    private static StoryVariableDefinition booleanDefinition(
        String key, boolean initial, StoryVariableDefinition.EvolutionPolicy policy
    ) {
        return new StoryVariableDefinition(key, StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER,
            new StoryValues.BooleanValue(initial), null, null, null, null, null, Set.of(), policy, null);
    }

    private static void set(StoryStateRuntime story, UUID player, String key, boolean value, String causation) throws Exception {
        story.mutate(new StoryState.Mutation(player, key, StoryState.MutationOperation.SET,
            new StoryValues.BooleanValue(value), causation)).toCompletableFuture().get(5, TimeUnit.SECONDS);
    }

    private static void add(StoryStateRuntime story, UUID player, String key, long amount, String causation) throws Exception {
        story.mutate(new StoryState.Mutation(player, key, StoryState.MutationOperation.ADD,
            new StoryValues.IntegerValue(amount), causation)).toCompletableFuture().get(5, TimeUnit.SECONDS);
    }

    static int count(Path database, String sql) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.createStatement();
             var rows = statement.executeQuery(sql)) {
            return rows.next() ? rows.getInt(1) : 0;
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static void await(java.util.function.BooleanSupplier condition) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(10);
        assertTrue(condition.getAsBoolean());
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
