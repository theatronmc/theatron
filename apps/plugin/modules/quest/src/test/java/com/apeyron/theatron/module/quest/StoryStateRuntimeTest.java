package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class StoryStateRuntimeTest {
    @TempDir Path temporaryDirectory;

    @Test
    void extensionDecimalAndEnumWritesKeepExactValuesAndAuthoredConstraintsAcrossRestart() throws Exception {
        Path database = temporaryDirectory.resolve("typed-extension-writes.sqlite");
        UUID player = UUID.randomUUID();
        var definitions = Map.of(
            "story:decimal", decimalDefinition("story:decimal", 8, StoryVariableDefinition.EvolutionPolicy.NONE),
            "story:enum", enumDefinition("story:enum", Set.of("closed", "open"), StoryVariableDefinition.EvolutionPolicy.NONE));
        var decimal = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:variable.decimal", "story:decimal");
        var choice = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:variable.enum", "story:enum");
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(database, executor, () -> false);
            state.activate(state.prepareActivation("typed", definitions));
            var writes = new StoryWriteRuntime(state, () -> true, (who, key) -> true);
            writes.submit(new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, decimal,
                StoryState.MutationOperation.SET, new StoryValues.DecimalValue("0.10000001")))
                .getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS);
            writes.submit(new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, decimal,
                StoryState.MutationOperation.ADD, new StoryValues.DecimalValue("0.2")))
                .getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS);
            writes.submit(new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, choice,
                StoryState.MutationOperation.SET, new StoryValues.EnumValue("open")))
                .getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertThrows(java.util.concurrent.ExecutionException.class, () -> writes.submit(
                new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, choice,
                    StoryState.MutationOperation.SET, new StoryValues.EnumValue("unknown")))
                .getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertThrows(java.util.concurrent.ExecutionException.class, () -> writes.submit(
                new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, decimal,
                    StoryState.MutationOperation.ADD, new StoryValues.DecimalValue("10")))
                .getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            writes.close(); state.close();
            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            restarted.activate(restarted.prepareActivation("typed", definitions));
            assertEquals(new StoryValues.DecimalValue("0.30000001"), restarted.valueFor(player, decimal.key()).orElseThrow().value());
            assertEquals(new StoryValues.EnumValue("open"), restarted.valueFor(player, choice.key()).orElseThrow().value());
            assertEquals(new StoryValues.EnumValue("closed"), restarted.valueFor(UUID.randomUUID(), choice.key()).orElseThrow().value());
            restarted.close();
        }
    }

    @Test
    void closingExtensionAdmissionDoesNotCancelAnAcceptedTransaction() throws Exception {
        var held = new AtomicBoolean(false);
        var tasks = new java.util.ArrayDeque<Runnable>();
        AsyncExecutor executor = task -> { if (held.get()) tasks.add(task); else task.run(); };
        StoryStateRuntime state = new StoryStateRuntime(temporaryDirectory.resolve("accepted.sqlite"), executor, () -> false);
        activate(state, integerVariable("story:visits"));
        var writes = new StoryWriteRuntime(state, () -> true, (who, key) -> true);
        held.set(true);
        var operation = writes.submit(new com.apeyron.theatron.api.story.StoryWriteContract.Request(UUID.randomUUID(),
            new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:variable.integer", "story:visits"),
            StoryState.MutationOperation.ADD, new StoryValues.IntegerValue(1)));
        assertFalse(operation.getCompletion().toCompletableFuture().isDone());
        writes.close();
        state.close();
        tasks.remove().run();
        assertTrue(operation.getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS).changed());
        assertTrue(tasks.isEmpty());
    }

    @Test
    void extensionWritesCommitBeforeReadsAndSurviveRestartWithoutRetry() throws Exception {
        Path database = temporaryDirectory.resolve("extension-write.sqlite");
        UUID player = UUID.randomUUID();
        var ref = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:variable.integer", "story:visits");
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime state = new StoryStateRuntime(database, executor, () -> false);
            activate(state, integerVariable("story:visits"));
            var activeThread = new AtomicBoolean(true);
            var writes = new StoryWriteRuntime(state, activeThread::get, (who, key) -> true);
            var request = new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, ref,
                StoryState.MutationOperation.ADD, new StoryValues.IntegerValue(1));
            var first = writes.submit(request);
            assertTrue(first.getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS).changed());
            assertEquals(new StoryValues.IntegerValue(1), state.valueFor(player, "story:visits").orElseThrow().value());
            assertEquals(new StoryValues.IntegerValue(0), state.valueFor(UUID.randomUUID(), "story:visits").orElseThrow().value());
            var second = writes.submit(request);
            assertFalse(first.getId().equals(second.getId()));
            second.getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS);
            var invalid = new com.apeyron.theatron.api.story.StoryWriteContract.Request(player, ref,
                StoryState.MutationOperation.ADD, new StoryValues.IntegerValue(10));
            assertThrows(java.util.concurrent.ExecutionException.class,
                () -> writes.submit(invalid).getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            var mismatch = new com.apeyron.theatron.api.story.StoryWriteContract.Request(player,
                new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:variable.boolean", "story:visits"),
                StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true));
            assertThrows(IllegalArgumentException.class, () -> writes.submit(mismatch));
            activeThread.set(false);
            assertThrows(IllegalStateException.class, () -> writes.submit(request));
            activeThread.set(true);
            writes.close();
            assertThrows(IllegalStateException.class, () -> writes.submit(request));
            state.close();
            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activate(restarted, integerVariable("story:visits"));
            assertEquals(new StoryValues.IntegerValue(2), restarted.valueFor(player, "story:visits").orElseThrow().value());
            restarted.close();
        }
    }

    @Test
    void commitsAndReplaysUnattributedServerMutationsButRejectsPlayerVariables() throws Exception {
        Path database = temporaryDirectory.resolve("server-flow.sqlite");
        RuntimeResourceView original = variable("story:server_done", false);
        JsonObject serverBody = original.body().deepCopy();
        serverBody.addProperty("scope", "server");
        RuntimeResourceView serverVariable = new RuntimeResourceView(original.key(), original.kind(), original.schemaVersion(), serverBody, original.requiredCapabilities(), original.assetHashes());
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            activate(first, serverVariable);
            StoryState.Mutation mutation = new StoryState.Mutation(null, "story:server_done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "global:server:occurrence-1");
            assertTrue(first.mutate(mutation).toCompletableFuture().get(5, TimeUnit.SECONDS).changed());
            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activate(restarted, serverVariable);
            assertEquals(new StoryValues.BooleanValue(true), restarted.valueFor(null, "story:server_done").orElseThrow().value());
            assertTrue(restarted.mutate(mutation).toCompletableFuture().get(5, TimeUnit.SECONDS).replayed());
            activate(restarted, variable("story:player_only", false));
            assertTrue(restarted.valueFor(null, "story:player_only").isEmpty());
            assertThrows(java.util.concurrent.ExecutionException.class, () -> restarted.mutate(new StoryState.Mutation(null, "story:player_only", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "global:invalid-player")).toCompletableFuture().get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void restoresACommittedPlayerBooleanAfterRestart() throws Exception {
        Path database = temporaryDirectory.resolve("story-state.sqlite");
        UUID playerId = UUID.randomUUID();

        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            activate(first, variable("story:met_guide", false));

            assertEquals(false, first.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            StoryState.MutationResult mutation = first.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "npc-click-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertTrue(mutation.changed());
            assertFalse(mutation.replayed());
            assertEquals(1, mutation.revision());
            assertEquals(true, first.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activate(restarted, variable("story:met_guide", false));

            assertEquals(true, restarted.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void replaysOneCausationWithoutAdvancingTheRevisionTwice() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("replay.sqlite"), executor, () -> false);
            activate(runtime, variable("story:met_guide", false));
            UUID playerId = UUID.randomUUID();

            StoryState.MutationResult first = runtime.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "npc-click-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            StoryState.MutationResult replay = runtime.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "npc-click-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            StoryState.MutationResult unchanged = runtime.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "npc-click-2")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(1, first.revision());
            assertTrue(replay.replayed());
            assertEquals(1, replay.revision());
            assertFalse(unchanged.changed());
            assertEquals(1, unchanged.revision());
        }
    }

    @Test
    void treatingTheAuthoredDefaultAsTheInitialValueDoesNotCreateARevision() throws Exception {
        Path database = temporaryDirectory.resolve("default.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            activate(runtime, variable("story:met_guide", false));

            StoryState.MutationResult unchanged = runtime.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "npc-click-default")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertFalse(unchanged.changed());
            assertEquals(0, unchanged.revision());

            activate(runtime, variable("story:met_guide", true));
            assertEquals(true, runtime.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activate(restarted, variable("story:met_guide", true));
            assertEquals(true, restarted.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void keepsTheSameVariableKeyIsolatedBetweenStoryNamespaces() throws Exception {
        Path database = temporaryDirectory.resolve("namespaces.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime firstStory = new StoryStateRuntime(database, executor, () -> false);
            activate(firstStory, variable(
                "story:met_guide", false, "4e8c847b-c0f5-43e8-8662-09ce9aca80ab"));
            firstStory.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "first-story"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            StoryStateRuntime secondStory = new StoryStateRuntime(database, executor, () -> false);
            activate(secondStory, variable(
                "story:met_guide", false, "824cb5b0-5a97-47ec-8402-e2ef8679ed42"));

            assertEquals(false, secondStory.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void preparesPersistenceOffThreadBeforeMainThreadPublication() throws Exception {
        AtomicBoolean primaryThread = new AtomicBoolean(false);
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("main-thread.sqlite"), executor, primaryThread::get);
            PreparedRuntimeMaterialization prepared = new QuestVariableMaterializer(runtime)
                .prepare(RuntimeMaterializationContext.local(), List.of(variable("story:met_guide", false)));

            primaryThread.set(true);
            prepared.apply();
            prepared.publish();

            assertEquals(false, runtime.valueFor(UUID.randomUUID(), "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void compensatesMemoryOnMainThreadAndPersistenceOffThread() throws Exception {
        Path database = temporaryDirectory.resolve("main-thread-compensation.sqlite");
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        AtomicBoolean primaryThread = new AtomicBoolean(false);
        RuntimeResourceView previous = variable("story:old_name", false, namespace);
        RuntimeResourceView renamed = variable(
            "story:new_name", false, namespace, "rename", "story:old_name");
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, primaryThread::get);
            activate(runtime, previous);
            runtime.mutate(new StoryState.Mutation(playerId, "story:old_name", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "before-compensation"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            PreparedRuntimeMaterialization prepared = new QuestVariableMaterializer(runtime)
                .prepare(RuntimeMaterializationContext.local(), List.of(renamed));
            primaryThread.set(true);
            prepared.apply();
            prepared.publish();
            assertTrue(runtime.valueFor(playerId, "story:new_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            prepared.compensate(RuntimeMaterializationContext.local(), List.of(previous));
            assertTrue(runtime.valueFor(playerId, "story:old_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            assertTrue(runtime.valueFor(playerId, "story:new_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).isEmpty());

            primaryThread.set(false);
            prepared.awaitCompensationDurability();
            Map<StoryStateRuntime.ValueKey, StoryStateRuntime.StoredValue> restored =
                new StoryStateDatabase(database, () -> false).load(namespace);
            assertTrue(((StoryValues.BooleanValue) restored.get(
                new StoryStateRuntime.ValueKey("story:old_name", playerId.toString())).value()).value());
            assertFalse(restored.containsKey(
                new StoryStateRuntime.ValueKey("story:new_name", playerId.toString())));
        }
    }

    @Test
    void discardsPreparedPersistenceWhenAnotherModuleCannotPrepare() throws Exception {
        Path database = temporaryDirectory.resolve("discarded-preparation.sqlite");
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        RuntimeResourceView previous = variable("story:old_name", false, namespace);
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            activate(runtime, previous);
            runtime.mutate(new StoryState.Mutation(playerId, "story:old_name", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "before-discard"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            PreparedRuntimeMaterialization prepared = new QuestVariableMaterializer(runtime)
                .prepare(RuntimeMaterializationContext.local(), List.of(variable(
                    "story:new_name", false, namespace, "rename", "story:old_name")));
            prepared.discard();

            Map<StoryStateRuntime.ValueKey, StoryStateRuntime.StoredValue> restored =
                new StoryStateDatabase(database, () -> false).load(namespace);
            assertTrue(((StoryValues.BooleanValue) restored.get(
                new StoryStateRuntime.ValueKey("story:old_name", playerId.toString())).value()).value());
            assertFalse(restored.containsKey(
                new StoryStateRuntime.ValueKey("story:new_name", playerId.toString())));
        }
    }

    @Test
    void failedPersistenceDoesNotPublishAValueOrReplaceTheActiveDefinitions() throws Exception {
        AtomicBoolean persistenceForbidden = new AtomicBoolean(false);
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("failed-write.sqlite"), executor, persistenceForbidden::get);
            activate(runtime, variable("story:met_guide", false));
            persistenceForbidden.set(true);

            assertThrows(
                Exception.class,
                () -> runtime.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "failed-click"))
                    .toCompletableFuture().get(5, TimeUnit.SECONDS)
            );
            assertEquals(false, runtime.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            assertThrows(IllegalStateException.class, () -> new QuestVariableMaterializer(runtime)
                .prepare(RuntimeMaterializationContext.local(), List.of(variable("story:met_guide", true))));
            assertEquals(false, runtime.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void activationDoesNotOverwriteACommitThatLandedAfterItsDatabaseRead() throws Exception {
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("activation-race.sqlite"), executor, () -> false);
            RuntimeResourceView definition = variable("story:met_guide", false);
            activate(runtime, definition);
            StoryStateRuntime.PreparedActivation stale = runtime.prepareActivation(
                "4e8c847b-c0f5-43e8-8662-09ce9aca80ab",
                java.util.Map.of("story:met_guide", new StoryVariableDefinition("story:met_guide", false))
            );

            runtime.mutate(new StoryState.Mutation(playerId, "story:met_guide", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "commit-during-activation"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            runtime.activate(stale);

            assertEquals(true, runtime.valueFor(playerId, "story:met_guide").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void retainsCompatibleStateAndRequiresExplicitRenameOrResetForEvolution() throws Exception {
        Path database = temporaryDirectory.resolve("evolution.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            RuntimeResourceView oldDefinition = variable("story:old_name", false);
            activate(runtime, oldDefinition);
            runtime.mutate(new StoryState.Mutation(playerId, "story:old_name", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "before-evolution"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            activate(runtime, variable("story:old_name", false));
            assertTrue(runtime.valueFor(playerId, "story:old_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            PreparedRuntimeMaterialization renamed = new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(variable(
                    "story:new_name", false, "4e8c847b-c0f5-43e8-8662-09ce9aca80ab", "rename", "story:old_name")));
            renamed.apply(); renamed.publish();
            assertTrue(runtime.valueFor(playerId, "story:new_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            renamed.compensate(RuntimeMaterializationContext.local(), List.of(oldDefinition));
            assertTrue(runtime.valueFor(playerId, "story:old_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            assertTrue(runtime.valueFor(playerId, "story:new_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).isEmpty());
            renamed.awaitCompensationDurability();

            PreparedRuntimeMaterialization migrated = new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(variable(
                    "story:new_name", false, "4e8c847b-c0f5-43e8-8662-09ce9aca80ab", "migrate", "story:old_name")));
            migrated.apply(); migrated.publish();

            assertThrows(IllegalArgumentException.class, () -> new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(integerVariable("story:new_name"))));

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            PreparedRuntimeMaterialization restart = new QuestVariableMaterializer(restarted).prepare(
                RuntimeMaterializationContext.local(), List.of(variable(
                    "story:new_name", false, "4e8c847b-c0f5-43e8-8662-09ce9aca80ab", null, null)));
            restart.apply(); restart.publish();
            assertTrue(restarted.valueFor(playerId, "story:new_name").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void rejectedCandidateDoesNotDisableMutationsForTheActiveDeployment() throws Exception {
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("rejected-candidate.sqlite"), executor, () -> false);
            activate(runtime, variable("story:active", false));

            assertThrows(IllegalArgumentException.class, () -> new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(integerVariable("story:active"))));

            runtime.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "active-after-rejection"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(runtime.valueFor(playerId, "story:active").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void rejectsTighterIntegerDecimalAndEnumConstraintsWithIncompatiblePersistedValues() throws Exception {
        assertRejectedConstraintEvolution(
            "integer", integerDefinition("story:value", 0, 10, StoryVariableDefinition.EvolutionPolicy.NONE),
            new StoryValues.IntegerValue(8),
            integerDefinition("story:value", 0, 5, StoryVariableDefinition.EvolutionPolicy.NONE));
        assertRejectedConstraintEvolution(
            "decimal", decimalDefinition("story:value", 3, StoryVariableDefinition.EvolutionPolicy.NONE),
            new StoryValues.DecimalValue("1.234"),
            decimalDefinition("story:value", 2, StoryVariableDefinition.EvolutionPolicy.NONE));
        assertRejectedConstraintEvolution(
            "enum", enumDefinition("story:value", Set.of("old", "new"), StoryVariableDefinition.EvolutionPolicy.NONE),
            new StoryValues.EnumValue("old"),
            enumDefinition("story:value", Set.of("new"), StoryVariableDefinition.EvolutionPolicy.NONE));
    }

    @Test
    void explicitResetAllowsTighterConstraintsAndDropsTheIncompatibleValue() throws Exception {
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("constraint-reset.sqlite"), executor, () -> false);
            StoryVariableDefinition initial = integerDefinition(
                "story:value", 0, 10, StoryVariableDefinition.EvolutionPolicy.NONE);
            runtime.activate(runtime.prepareActivation(namespace, Map.of(initial.key(), initial)));
            runtime.mutate(new StoryState.Mutation(playerId, initial.key(), StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(8), "before-reset")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            StoryVariableDefinition reset = integerDefinition(
                "story:value", 0, 5, StoryVariableDefinition.EvolutionPolicy.RESET);
            runtime.activate(runtime.prepareActivation(namespace, Map.of(reset.key(), reset)));

            assertEquals(0, ((StoryValues.IntegerValue) runtime.valueFor(playerId, reset.key()).orElseThrow().value()).value());
        }
    }

    @Test
    void discardedSameTypeResetRestoresTheDurableActiveValue() throws Exception {
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        Path database = temporaryDirectory.resolve("discarded-reset.sqlite");
        try (TestExecutor executor = new TestExecutor()) {
            StoryVariableDefinition active = integerDefinition(
                "story:value", 0, 10, StoryVariableDefinition.EvolutionPolicy.NONE);
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            runtime.activate(runtime.prepareActivation(namespace, Map.of(active.key(), active)));
            runtime.mutate(new StoryState.Mutation(playerId, active.key(), StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(8), "before-discarded-reset"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            StoryStateRuntime.PreparedActivation previous = runtime.currentActivation();
            StoryVariableDefinition candidate = integerDefinition(
                "story:value", 0, 5, StoryVariableDefinition.EvolutionPolicy.RESET);
            StoryStateRuntime.PreparedActivation prepared = runtime.prepareActivation(
                namespace, Map.of(candidate.key(), candidate));
            runtime.rollbackPersistence(previous, prepared);
            runtime.close();

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            restarted.activate(restarted.prepareActivation(namespace, Map.of(active.key(), active)));
            assertEquals(8, ((StoryValues.IntegerValue) restarted.valueFor(playerId, active.key())
                .orElseThrow().value()).value());
            restarted.close();
        }
    }

    @Test
    void discardingAnUnrelatedCandidateDoesNotRestoreAnEarlierPublishedReset() throws Exception {
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        Path database = temporaryDirectory.resolve("published-reset.sqlite");
        try (TestExecutor executor = new TestExecutor()) {
            StoryVariableDefinition initial = integerDefinition(
                "story:value", 0, 10, StoryVariableDefinition.EvolutionPolicy.NONE);
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            runtime.activate(runtime.prepareActivation(namespace, Map.of(initial.key(), initial)));
            runtime.mutate(new StoryState.Mutation(playerId, initial.key(), StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(8), "before-published-reset"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            StoryVariableDefinition reset = integerDefinition(
                "story:value", 0, 5, StoryVariableDefinition.EvolutionPolicy.RESET);
            runtime.activate(runtime.prepareActivation(namespace, Map.of(reset.key(), reset)));
            StoryStateRuntime.PreparedActivation activeReset = runtime.currentActivation();
            StoryVariableDefinition unrelated = new StoryVariableDefinition("story:other", false);
            StoryStateRuntime.PreparedActivation unrelatedCandidate = runtime.prepareActivation(
                namespace, Map.of(reset.key(), reset, unrelated.key(), unrelated));
            runtime.rollbackPersistence(activeReset, unrelatedCandidate);
            runtime.close();

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            restarted.activate(restarted.prepareActivation(namespace, Map.of(reset.key(), reset)));
            assertEquals(0, ((StoryValues.IntegerValue) restarted.valueFor(playerId, reset.key())
                .orElseThrow().value()).value());
            restarted.close();
        }
    }

    @Test
    void explicitResetAppliesAfterRestartWhenPersistedConstraintsChange() throws Exception {
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        Path database = temporaryDirectory.resolve("restart-reset.sqlite");
        try (TestExecutor executor = new TestExecutor()) {
            StoryVariableDefinition initial = integerDefinition(
                "story:value", 0, 10, StoryVariableDefinition.EvolutionPolicy.NONE);
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            first.activate(first.prepareActivation(namespace, Map.of(initial.key(), initial)));
            first.mutate(new StoryState.Mutation(playerId, initial.key(), StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(8), "before-restart-reset"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            first.close();

            StoryVariableDefinition reset = integerDefinition(
                "story:value", 0, 5, StoryVariableDefinition.EvolutionPolicy.RESET);
            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            restarted.activate(restarted.prepareActivation(namespace, Map.of(reset.key(), reset)));

            assertEquals(0, ((StoryValues.IntegerValue) restarted.valueFor(playerId, reset.key())
                .orElseThrow().value()).value());
            restarted.close();
        }
    }

    @Test
    void retainPolicyKeepsTheOldVariableWhileCreatingANewOne() throws Exception {
        Path database = temporaryDirectory.resolve("retain-evolution.sqlite");
        UUID playerId = UUID.randomUUID();
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            RuntimeResourceView oldDefinition = variable("story:old_value", false, namespace);
            activate(runtime, oldDefinition);
            runtime.mutate(new StoryState.Mutation(playerId, "story:old_value", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "retain-old"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            PreparedRuntimeMaterialization retained = new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(
                    oldDefinition,
                    variable("story:new_value", false, namespace, "retain", "story:old_value")));
            retained.apply();
            retained.publish();

            assertTrue(runtime.valueFor(playerId, "story:old_value").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            assertFalse(runtime.valueFor(playerId, "story:new_value").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void restartMarksAnUnresolvedTransitionAmbiguousInsteadOfReplayingIt() throws Exception {
        Path database = temporaryDirectory.resolve("transition-recovery.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            activate(first, variable("story:active", false));
            StoryStateDatabase.TransitionClaim claim = first.claimTransition(playerId, "story:quest:start")
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(claim.claimed());

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activate(restarted, variable("story:active", false));
            StoryStateDatabase.TransitionClaim retry = restarted.claimTransition(playerId, "story:quest:start")
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertFalse(retry.claimed());
            try (var connection = java.sql.DriverManager.getConnection("jdbc:sqlite:" + database);
                 var statement = connection.prepareStatement(
                     "SELECT outcome FROM quest_transition_receipts WHERE receipt_id=?")) {
                statement.setString(1, claim.receiptId());
                try (var row = statement.executeQuery()) {
                    assertTrue(row.next());
                    assertEquals("ambiguous", row.getString(1));
                }
            }
        }
    }

    @Test
    void restartRetriesOnlyPoliciesThatDeclareReplaySafeDelivery() throws Exception {
        Path database = temporaryDirectory.resolve("safe-transition-retry.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            activate(first, variable("story:active", false));
            StoryStateDatabase.TransitionClaim firstAttempt = first.claimTransition(
                playerId, "story:quest:reward", StoryStateDatabase.DeliveryPolicy.IDEMPOTENT_RECONCILABLE)
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(firstAttempt.claimed());

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activate(restarted, variable("story:active", false));
            StoryStateDatabase.TransitionClaim retry = restarted.claimTransition(
                playerId, "story:quest:reward", StoryStateDatabase.DeliveryPolicy.IDEMPOTENT_RECONCILABLE)
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(retry.claimed());
            assertEquals(firstAttempt.receiptId(), retry.receiptId());

            restarted.completeTransition(retry.receiptId(), true, null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            StoryStateRuntime completedRestart = new StoryStateRuntime(database, executor, () -> false);
            activate(completedRestart, variable("story:active", false));
            assertFalse(completedRestart.claimTransition(
                playerId, "story:quest:reward", StoryStateDatabase.DeliveryPolicy.IDEMPOTENT_RECONCILABLE)
                .toCompletableFuture().get(5, TimeUnit.SECONDS).claimed());
        }
    }

    @Test
    void restartHonorsTheDeclaredDeliveryPolicyForEveryTransitionClass() throws Exception {
        Path database = temporaryDirectory.resolve("transition-policy-matrix.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            activate(first, variable("story:active", false));
            for (StoryStateDatabase.DeliveryPolicy policy : StoryStateDatabase.DeliveryPolicy.values()) {
                String transition = "story:quest:" + policy.name().toLowerCase();
                StoryStateDatabase.TransitionClaim initial = first.claimTransition(playerId, transition, policy)
                    .toCompletableFuture().get(5, TimeUnit.SECONDS);
                assertTrue(initial.claimed(), policy.name());
                assertFalse(first.claimTransition(playerId, transition, policy)
                    .toCompletableFuture().get(5, TimeUnit.SECONDS).claimed(), policy.name());

                StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
                activate(restarted, variable("story:active", false));
                StoryStateDatabase.TransitionClaim afterRestart = restarted.claimTransition(playerId, transition, policy)
                    .toCompletableFuture().get(5, TimeUnit.SECONDS);
                boolean replaySafe = policy == StoryStateDatabase.DeliveryPolicy.IDEMPOTENT_RECONCILABLE
                    || policy == StoryStateDatabase.DeliveryPolicy.AT_LEAST_ONCE;
                assertEquals(replaySafe, afterRestart.claimed(), policy.name());
                assertEquals(initial.receiptId(), afterRestart.receiptId(), policy.name());
                if (replaySafe) restarted.completeTransition(afterRestart.receiptId(), true, null)
                    .toCompletableFuture().get(5, TimeUnit.SECONDS);
            }
        }
    }

    @Test
    void stoppedDatabaseBackupRestoresValuesNamespaceAndTransitionReceipts() throws Exception {
        Path database = temporaryDirectory.resolve("backup-source.sqlite");
        Path backup = temporaryDirectory.resolve("backup-copy.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime first = new StoryStateRuntime(database, executor, () -> false);
            activate(first, variable("story:active", false));
            first.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "backup-value"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            StoryStateDatabase.TransitionClaim receipt = first.claimTransition(playerId, "story:quest:start")
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            first.completeTransition(receipt.receiptId(), true, null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            first.close();
            java.nio.file.Files.copy(database, backup);

            StoryStateRuntime changed = new StoryStateRuntime(database, executor, () -> false);
            activate(changed, variable("story:active", false));
            changed.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "after-backup"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            changed.close();
            java.nio.file.Files.copy(backup, database, java.nio.file.StandardCopyOption.REPLACE_EXISTING);

            StoryStateRuntime restored = new StoryStateRuntime(database, executor, () -> false);
            activate(restored, variable("story:active", false));
            assertTrue(restored.valueFor(playerId, "story:active").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            StoryStateDatabase.TransitionClaim duplicate = restored.claimTransition(playerId, "story:quest:start")
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertFalse(duplicate.claimed());
        }
    }

    @Test
    void exportsAndPurgesQuarantineOnlyWithExactNamespaceConfirmation() throws Exception {
        Path database = temporaryDirectory.resolve("quarantine-operations.sqlite");
        Path export = temporaryDirectory.resolve("recovery/quarantine.jsonl");
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            activate(runtime, variable("story:removed", false, namespace));
            runtime.mutate(new StoryState.Mutation(playerId, "story:removed", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "quarantine-value"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            PreparedRuntimeMaterialization replacement = new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(variable("story:replacement", false, namespace)));
            replacement.apply();
            replacement.publish();

            assertEquals(1, runtime.quarantineCount().toCompletableFuture().get(5, TimeUnit.SECONDS));
            StoryStateRuntime.QuarantineExport result = runtime.exportQuarantine(export)
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, result.rows());
            String exported = java.nio.file.Files.readString(export);
            assertTrue(exported.contains("\"variableKey\":\"story:removed\""));
            assertTrue(exported.contains(playerId.toString()));

            assertThrows(java.util.concurrent.ExecutionException.class, () -> runtime.purgeQuarantine("wrong")
                .toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertEquals(1, runtime.purgeQuarantine(namespace).toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertEquals(0, runtime.quarantineCount().toCompletableFuture().get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void integrityFailureDisablesMutationUntilAHealthyActivation() throws Exception {
        Path database = temporaryDirectory.resolve("integrity-failure.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            RuntimeResourceView definition = variable("story:active", false);
            activate(runtime, definition);
            java.nio.file.Files.writeString(database, "not a sqlite database",
                java.nio.file.StandardOpenOption.TRUNCATE_EXISTING);

            assertThrows(Exception.class, () -> new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(definition)));
            assertThrows(java.util.concurrent.ExecutionException.class, () -> runtime.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "after-integrity-failure"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS));
        }
    }

    @Test
    void runtimeStorageFailureLatchesMutationOffUntilHealthyReactivation() throws Exception {
        Path database = temporaryDirectory.resolve("runtime-storage-loss.sqlite");
        Path healthy = temporaryDirectory.resolve("runtime-storage-loss.backup");
        UUID playerId = UUID.randomUUID();
        RuntimeResourceView definition = variable("story:active", false);
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(database, executor, () -> false);
            activate(runtime, definition);
            runtime.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "before-storage-loss"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            java.nio.file.Files.copy(database, healthy);
            java.nio.file.Files.writeString(database, "not a sqlite database",
                java.nio.file.StandardOpenOption.TRUNCATE_EXISTING);

            assertThrows(java.util.concurrent.ExecutionException.class, () -> runtime.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "detect-storage-loss"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS));
            java.nio.file.Files.copy(healthy, database, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            java.util.concurrent.ExecutionException disabled = assertThrows(
                java.util.concurrent.ExecutionException.class, () -> runtime.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "while-disabled"))
                    .toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertTrue(disabled.getCause().getMessage().contains("disabled until recovery"));

            PreparedRuntimeMaterialization recovered = new QuestVariableMaterializer(runtime).prepare(
                RuntimeMaterializationContext.local(), List.of(definition));
            recovered.apply();
            recovered.publish();
            runtime.mutate(new StoryState.Mutation(playerId, "story:active", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "after-recovery"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertFalse(runtime.valueFor(playerId, "story:active").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    private static void activate(StoryStateRuntime runtime, RuntimeResourceView resource) throws Exception {
        PreparedRuntimeMaterialization prepared = new QuestVariableMaterializer(runtime)
            .prepare(RuntimeMaterializationContext.local(), List.of(resource));
        prepared.apply();
        prepared.publish();
    }

    private static RuntimeResourceView variable(String key, boolean initialValue) {
        return variable(key, initialValue, "4e8c847b-c0f5-43e8-8662-09ce9aca80ab");
    }

    private static RuntimeResourceView variable(String key, boolean initialValue, String namespace) {
        return variable(key, initialValue, namespace, null, null);
    }

    private static RuntimeResourceView variable(String key, boolean initialValue, String namespace,
                                                String evolutionMode, String fromKey) {
        JsonObject body = new JsonObject();
        body.addProperty("type", "boolean");
        body.addProperty("scope", "player");
        body.addProperty("initialValue", initialValue);
        body.addProperty("variableKey", key);
        body.addProperty("storyNamespace", namespace);
        if (evolutionMode != null) {
            JsonObject evolution = new JsonObject(); evolution.addProperty("mode", evolutionMode);
            if (fromKey != null) evolution.addProperty("fromKey", fromKey);
            body.add("evolution", evolution);
        }
        return new RuntimeResourceView(
            "direct:component/" + key,
            "variable",
            1,
            body,
            List.of("story-state"),
            List.of()
        );
    }

    private static RuntimeResourceView integerVariable(String key) {
        JsonObject body = new JsonObject();
        body.addProperty("type", "integer"); body.addProperty("scope", "player");
        body.addProperty("initialValue", 0); body.addProperty("variableKey", key);
        body.addProperty("storyNamespace", "4e8c847b-c0f5-43e8-8662-09ce9aca80ab");
        JsonObject constraints = new JsonObject(); constraints.addProperty("min", 0); constraints.addProperty("max", 5);
        body.add("constraints", constraints);
        return new RuntimeResourceView("direct:component/" + key, "variable", 1, body, List.of("story-state"), List.of());
    }

    private void assertRejectedConstraintEvolution(
        String fileStem,
        StoryVariableDefinition initial,
        StoryValues.Value persisted,
        StoryVariableDefinition tightened
    ) throws Exception {
        String namespace = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime runtime = new StoryStateRuntime(
                temporaryDirectory.resolve("constraint-" + fileStem + ".sqlite"), executor, () -> false);
            runtime.activate(runtime.prepareActivation(namespace, Map.of(initial.key(), initial)));
            runtime.mutate(new StoryState.Mutation(playerId, initial.key(), StoryState.MutationOperation.SET,
                persisted, "persist-" + fileStem)).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertThrows(IllegalArgumentException.class,
                () -> runtime.prepareActivation(namespace, Map.of(tightened.key(), tightened)));

            StoryValues.Value active = runtime.valueFor(playerId, initial.key()).orElseThrow().value();
            assertEquals(persisted, active);
        }
    }

    private static StoryVariableDefinition integerDefinition(
        String key, long min, long max, StoryVariableDefinition.EvolutionPolicy policy
    ) {
        return new StoryVariableDefinition(key, StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER,
            new StoryValues.IntegerValue(0), min, max, null, null, null, Set.of(), policy, null);
    }

    private static StoryVariableDefinition decimalDefinition(
        String key, int scale, StoryVariableDefinition.EvolutionPolicy policy
    ) {
        return new StoryVariableDefinition(key, StoryValues.ValueType.DECIMAL, StoryValues.Scope.PLAYER,
            new StoryValues.DecimalValue("0"), null, null, new java.math.BigDecimal("0"),
            new java.math.BigDecimal("10"), scale, Set.of(), policy, null);
    }

    private static StoryVariableDefinition enumDefinition(
        String key, Set<String> values, StoryVariableDefinition.EvolutionPolicy policy
    ) {
        return new StoryVariableDefinition(key, StoryValues.ValueType.ENUM, StoryValues.Scope.PLAYER,
            new StoryValues.EnumValue(values.stream().min(String::compareTo).orElseThrow()),
            null, null, null, null, null, values, policy, null);
    }

    private static final class TestExecutor implements AsyncExecutor, AutoCloseable {
        private final ExecutorService executor = Executors.newCachedThreadPool();

        @Override public void execute(Runnable task) {
            executor.execute(task);
        }

        @Override public void close() throws InterruptedException {
            executor.shutdownNow();
            executor.awaitTermination(5, TimeUnit.SECONDS);
        }
    }
}
