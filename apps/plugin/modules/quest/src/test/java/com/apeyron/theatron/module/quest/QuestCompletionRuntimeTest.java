package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class QuestCompletionRuntimeTest {
    private static final String NAMESPACE = "4e8c847b-c0f5-43e8-8662-09ce9aca80ab";
    private static final String QUEST_KEY = "story:quest";

    @TempDir Path temporaryDirectory;

    @Test
    void frozenServerConsequencesDispatchWithoutAnOnlinePlayerAndAwaitTheHost() throws Exception {
        JsonObject metadata = com.google.gson.JsonParser.parseString("""
            {"program":{"key":"module:quest/recovery","root":"called"},"requiresOnline":false,"actionNodes":[]}
            """).getAsJsonObject();
        String serialized = com.apeyron.theatron.api.runtime.CanonicalJson.serialize(metadata);
        var capabilities = List.of("flow:quest-completion");
        var source = new QuestCompletionDispatcher.CompletionPlan("plan:recovery", QUEST_KEY, 1, "flow-book",
            QuestCompletionDispatcher.CompletionPlan.contentHashFor("plan:recovery", QUEST_KEY, 1, "flow-book", serialized, List.of(), capabilities),
            serialized, List.of(), capabilities);
        JsonObject published = com.google.gson.JsonParser.parseString("""
            {"compiled":{"nodes":[{"id":"called","entryId":"theatron:quest.completion-server-called"}]}}
            """).getAsJsonObject();
        published.addProperty("lockSha256", "a".repeat(64)); published.addProperty("graphSha256", "b".repeat(64));
        JsonObject lock = new JsonObject(); lock.addProperty("lockSha256", "a".repeat(64)); lock.add("resources", new JsonArray());
        var context = QuestCompletionTestSupport.context().withResources((kind, key) -> {
            if (kind.equals("theatron:flow.graph") && key.equals("module:quest/recovery"))
                return java.util.Optional.of(new RuntimeResourceView(key, kind, 1, published, List.of(), List.of()));
            if (kind.equals("theatron:extensions.lock") && key.equals("server:extension-lock"))
                return java.util.Optional.of(new RuntimeResourceView(key, kind, 1, lock, List.of(), List.of()));
            return java.util.Optional.empty();
        });
        var captured = QuestCompletionProgram.capture(context, source);
        assertThrows(IllegalArgumentException.class, () -> QuestCompletionProgram.capture(QuestCompletionTestSupport.context(), source));
        published.addProperty("graphSha256", "c".repeat(64));
        assertEquals("b".repeat(64), QuestCompletionProgram.read(captured).program().publishedGraph().get("graphSha256").getAsString());
        Path database = temporaryDirectory.resolve("server-invocation.sqlite");
        UUID player = UUID.randomUUID();
        var main = new com.apeyron.theatron.api.MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public com.apeyron.theatron.api.Registration later(long ticks, Runnable task) { throw new AssertionError(); }
            @Override public com.apeyron.theatron.api.Registration repeating(long delay, long period, Runnable task) { throw new AssertionError(); }
        };
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = resource("plan:recovery").body();
            body.getAsJsonObject("completionPlan").add("graph", com.google.gson.JsonParser.parseString(captured.serializedGraph()));
            QuestCompletionTestSupport.withProgram(body.getAsJsonObject("completionPlan"));
            var activation = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(),
                List.of(new RuntimeResourceView("quest", "quest", 4, body, List.of(), List.of())));
            activation.apply(); activation.publish(); activation.afterPublish();
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "server-invocation:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var completion = story.completion(player, QUEST_KEY).orElseThrow();
            var invoked = new CompletableFuture<com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence>();
            var acknowledgement = new CompletableFuture<com.apeyron.theatron.api.flow.FlowInvocationContract.Result>();
            var dispatcher = new QuestGraphCompletionDispatcher(story, main, () -> (program, root, event, journal) -> {
                assertEquals("module:quest/recovery", program.key()); assertEquals("called", root);
                invoked.complete(event); return acknowledgement;
            });
            var result = dispatcher.dispatch(completion).toCompletableFuture();
            var event = invoked.get(5, TimeUnit.SECONDS);
            assertEquals(player, event.getPlayerId());
            assertEquals(new EntryValue.StringValue(completion.occurrence().occurrenceId()), event.getValues().get("theatron:quest.completion"));
            assertEquals(3, event.getValues().size()); assertFalse(result.isDone());
            acknowledgement.complete(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.COMPLETED);
            assertEquals(QuestCompletionDispatcher.DispatchResult.ACCEPTED, result.get(5, TimeUnit.SECONDS));
            quests.close(); story.close();
            StoryStateRuntime restored = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(restored);
            var resumed = new QuestGraphCompletionDispatcher(restored, main, () -> (program, root, replay, journal) -> {
                assertEquals(event.getValues(), replay.getValues()); return acknowledgement;
            });
            assertEquals(QuestCompletionDispatcher.DispatchResult.ACCEPTED, resumed.dispatch(completion).toCompletableFuture().get(5, TimeUnit.SECONDS));
            restored.close();
        }
    }

    @Test
    void convergingActionPathsShareOneDurableOutcomeAcrossRestart() throws Exception {
        Path database = temporaryDirectory.resolve("converging-actions.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests);
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "convergence:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var completion = story.completion(player, QUEST_KEY).orElseThrow();
            var journal = new QuestActionJournal(story.completionJournal(completion, "a".repeat(64), java.util.Set.of()), java.util.Set.of("reward"));
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, journal.begin("b".repeat(64), "reward").toCompletableFuture().get());
            var secondPath = journal.begin("c".repeat(64), "reward").toCompletableFuture();
            assertFalse(secondPath.isDone(), "a converging path waits instead of cancelling the first effect");
            var outcome = new ExecutionOutcome.Completed("out", java.util.Map.of());
            var inputs = java.util.Map.<String, EntryValue>of("example:amount", new EntryValue.IntegerValue(2));
            assertTrue(journal.complete("b".repeat(64), outcome, inputs).toCompletableFuture().get());
            var replayed = (InvocationJournal.Admission.Replay) secondPath.get();
            assertEquals(outcome, replayed.getOutcome()); assertEquals(inputs, replayed.getInputs());
            quests.close(); story.close();
            StoryStateRuntime restored = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(restored);
            var resumed = new QuestActionJournal(restored.completionJournal(completion, "a".repeat(64), java.util.Set.of()), java.util.Set.of("reward"));
            var replay = (InvocationJournal.Admission.Replay) resumed.begin("d".repeat(64), "reward").toCompletableFuture().get();
            assertEquals(outcome, replay.getOutcome()); assertEquals(inputs, replay.getInputs());
            restored.close();
        }
    }

    @Test
    void graphOutcomesSurviveRestartAndPendingEffectsOrChangedProgramsCannotReplay() throws Exception {
        Path database = temporaryDirectory.resolve("graph-journal.sqlite");
        UUID player = UUID.randomUUID();
        String graph = "a".repeat(64), completedStep = "b".repeat(64), pendingStep = "c".repeat(64);
        JsonObject structured = new JsonObject(); structured.addProperty("x", 12);
        var inputs = java.util.Map.<String, EntryValue>of(
            "example:integer", new EntryValue.IntegerValue(9_007_199_254_740_991L),
            "example:decimal", new EntryValue.DecimalValue("12.345678901"),
            "example:boolean", new EntryValue.BooleanValue(true),
            "example:string", new EntryValue.StringValue("A saved choice"),
            "example:reference", new EntryValue.ReferenceValue("theatron:quest", QUEST_KEY),
            "example:structured", new EntryValue.StructuredValue("example:position", structured));
        var outcome = new ExecutionOutcome.Completed("out", inputs);
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests);
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "journal:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var completion = story.completion(player, QUEST_KEY).orElseThrow();
            assertEquals(inputs, story.completionContext(completion, graph, inputs).toCompletableFuture().get());
            assertEquals(inputs, story.completionContext(completion, graph, java.util.Map.of()).toCompletableFuture().get(), "event context is immutable");
            var journal = story.completionJournal(completion, graph, java.util.Set.of());
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, journal.begin(completedStep, "first").toCompletableFuture().get());
            assertTrue(journal.complete(completedStep, outcome, inputs).toCompletableFuture().get());
            assertFalse(journal.complete(completedStep, outcome, inputs).toCompletableFuture().get(), "outcomes are immutable");
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, journal.begin(pendingStep, "second").toCompletableFuture().get());
            quests.close(); story.close();

            StoryStateRuntime restored = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(restored);
            assertEquals(inputs, restored.completionContext(completion, graph, java.util.Map.of()).toCompletableFuture().get(), "original context survives restart");
            assertEquals(null, restored.completionContext(completion, "d".repeat(64), inputs).toCompletableFuture().get());
            var restoredJournal = restored.completionJournal(completion, graph, java.util.Set.of());
            var replay = (InvocationJournal.Admission.Replay) restoredJournal.begin(completedStep, "first").toCompletableFuture().get();
            assertEquals(outcome, replay.getOutcome()); assertEquals(inputs, replay.getInputs());
            assertEquals(InvocationJournal.Admission.Refuse.INSTANCE, restoredJournal.begin(pendingStep, "second").toCompletableFuture().get(),
                "an interrupted external effect is not automatically repeated");
            assertEquals(InvocationJournal.Admission.Refuse.INSTANCE,
                restored.completionJournal(completion, "d".repeat(64), java.util.Set.of()).begin("e".repeat(64), "changed").toCompletableFuture().get(),
                "one completion cannot resume a different graph");
            var foreign = new QuestCompletionDispatcher.CommittedCompletion(
                QuestCompletionDispatcher.CompletionOccurrence.of(NAMESPACE, UUID.randomUUID(), QUEST_KEY, 0), completion.plan());
            assertThrows(IllegalArgumentException.class, () -> restored.completionJournal(foreign, graph, java.util.Set.of()));
            assertEquals(null, restored.completionContext(foreign, graph, inputs).toCompletableFuture().get());
            assertThrows(java.util.concurrent.ExecutionException.class,
                () -> restoredJournal.begin(completedStep, "wrong-node").toCompletableFuture().get());
            restored.close();
        }
    }

    @Test
    void joinAndPublicationRecoveryDoNotDispatchAnAlreadyRunningCompletion() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("in-flight.sqlite"), executor, () -> false);
            activateVariables(story);
            List<CompletableFuture<QuestCompletionDispatcher.DispatchResult>> attempts = new CopyOnWriteArrayList<>();
            List<Throwable> failures = new CopyOnWriteArrayList<>();
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, failures::add);
            QuestCompletionDispatcher dispatcher = completion -> {
                var result = new CompletableFuture<QuestCompletionDispatcher.DispatchResult>();
                attempts.add(result);
                return result;
            };
            quests.completionDispatcher(dispatcher);
            RuntimeResourceView quest = resource("plan:story:quest");
            JsonObject body = quest.body();
            JsonObject plan = body.getAsJsonObject("completionPlan");
            JsonObject action = new JsonObject();
            action.addProperty("key", "message");
            action.addProperty("nodeType", "action.message");
            action.addProperty("recoveryClass", "ephemeral");
            action.add("config", new JsonObject());
            plan.getAsJsonArray("actions").add(action);
            QuestCompletionTestSupport.withProgram(plan);
            quest = new RuntimeResourceView(quest.key(), quest.kind(), quest.schemaVersion(), body,
                quest.requiredCapabilities(), quest.assetHashes());
            var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(quest));
            prepared.apply(); prepared.publish(); prepared.afterPublish();
            UUID player = UUID.randomUUID();
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "in-flight:first")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, attempts.size());
            quests.playerAvailable(player);
            quests.completionDispatcher(dispatcher);
            quests.activate(quests.definitions());
            assertEquals(1, attempts.size(), "all recovery sources share one in-flight occurrence");

            attempts.getFirst().complete(QuestCompletionDispatcher.DispatchResult.REJECTED);
            quests.playerAvailable(player);
            assertEquals(2, attempts.size(), "refusal remains eligible for later recovery");
            attempts.get(1).completeExceptionally(new IllegalStateException("temporarily unavailable"));
            quests.playerAvailable(player);
            assertEquals(3, attempts.size());
            assertEquals(1, failures.size());
            attempts.get(2).complete(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            quests.playerAvailable(player);
            quests.completionDispatcher(dispatcher);
            assertEquals(3, attempts.size(), "accepted work is not dispatched again");
            quests.close();
            quests.completionDispatcher(dispatcher);
            assertEquals(3, attempts.size());
            story.close();
        }
    }

    @Test
    void firstQualifyingMutationDispatchesOneStableCommittedOccurrence() throws Exception {
        Path database = temporaryDirectory.resolve("completion-occurrence.sqlite");
        UUID playerId = UUID.randomUUID();
        List<QuestCompletionDispatcher.CommittedCompletion> dispatched = new CopyOnWriteArrayList<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            quests.completionDispatcher(completion -> {
                dispatched.add(completion);
                return CompletableFuture.completedFuture(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            });
            activateQuest(quests);

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "completion:first"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "completion:unchanged"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "completion:rollback"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "completion:toggle-back"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(1, dispatched.size());
            QuestCompletionDispatcher.CommittedCompletion completion = dispatched.getFirst();
            assertEquals(QuestCompletionDispatcher.CompletionOccurrence.of(
                NAMESPACE, playerId, QUEST_KEY, 0), completion.occurrence());
            assertEquals("plan:story:quest", completion.plan().planId());
            assertTrue(story.isCompleted(playerId, QUEST_KEY));
            assertEquals(completion, story.completion(playerId, QUEST_KEY).orElseThrow());
            quests.close();
            story.close();

            List<QuestCompletionDispatcher.CommittedCompletion> afterRestart = new CopyOnWriteArrayList<>();
            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(restarted);
            QuestProjectionRuntime restartedQuests = new QuestProjectionRuntime(
                restarted, Runnable::run, ignored -> {});
            restartedQuests.completionDispatcher(restartedCompletion -> {
                afterRestart.add(restartedCompletion);
                return CompletableFuture.completedFuture(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            });
            activateQuest(restartedQuests, "plan:story:quest:v2");

            assertTrue(restarted.isCompleted(playerId, QUEST_KEY));
            assertEquals(completion, restarted.completion(playerId, QUEST_KEY).orElseThrow());
            assertEquals(1, latchCount(database));
            assertTrue(afterRestart.isEmpty(), "activation recognizes a latch but does not synthesize dispatch");
            restartedQuests.close();
            restarted.close();
        }
    }

    @Test
    void corruptCompletionLatchDisablesRecoveryAndNewMutations() throws Exception {
        Path database = temporaryDirectory.resolve("corrupt-completion-latch.sqlite");
        UUID playerId = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime initial = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(initial);
            initial.close();
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var statement = connection.prepareStatement("""
                    INSERT INTO quest_completion_latches
                      (story_namespace,player_id,quest_key,cycle,occurrence_id,plan_id,plan_version,
                       deployment_id,plan_payload)
                    VALUES (?,?,?,?,?,?,?,?,?)
                    """)) {
                statement.setString(1, NAMESPACE);
                statement.setString(2, playerId.toString());
                statement.setString(3, QUEST_KEY);
                statement.setInt(4, 0);
                statement.setString(5, "not-the-derived-occurrence");
                statement.setString(6, "plan:story:quest");
                statement.setInt(7, 1);
                statement.setString(8, "local");
                statement.setString(9, "{}");
                statement.executeUpdate();
            }

            StoryStateRuntime restarted = new StoryStateRuntime(database, executor, () -> false);
            assertThrows(Exception.class, () -> activateVariables(restarted));
            assertThrows(java.util.concurrent.ExecutionException.class, () -> restarted.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "corruption-must-fail-closed"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS));
            restarted.close();
        }
    }

    @Test
    void committedLatchPreventsProjectionFromReopeningAfterCompletionVariableRollback() throws Exception {
        Path database = temporaryDirectory.resolve("completion-status.sqlite");
        UUID playerId = UUID.randomUUID();
        List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            quests.subscribe(updates::add);
            activateQuest(quests);
            quests.playerAvailable(playerId);

            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "status:complete"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(story.isCompleted(playerId, QUEST_KEY));
            assertTrue(updates.stream().flatMap(update -> update.transitions().stream())
                .anyMatch(transition -> transition.to() == QuestRuntime.Status.COMPLETED));

            int transitionCount = updates.stream().mapToInt(update -> update.transitions().size()).sum();
            story.mutate(new StoryState.Mutation(playerId, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(false), "status:rollback"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertTrue(story.isCompleted(playerId, QUEST_KEY));
            assertEquals(transitionCount,
                updates.stream().mapToInt(update -> update.transitions().size()).sum());
            assertFalse(updates.stream().flatMap(update -> update.transitions().stream())
                .anyMatch(transition -> transition.to() == QuestRuntime.Status.ACTIVE));
            quests.close();
            story.close();
        }
    }

    @Test
    void globalResetClearsLatchesAndJournalsSoTheQuestCompletesAndDispatchesAgain() throws Exception {
        Path database = temporaryDirectory.resolve("reset-completion.sqlite");
        UUID player = UUID.randomUUID();
        String graph = "a".repeat(64), step = "b".repeat(64);
        List<QuestCompletionDispatcher.CommittedCompletion> dispatched = new CopyOnWriteArrayList<>();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            quests.completionDispatcher(completion -> {
                dispatched.add(completion);
                return CompletableFuture.completedFuture(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            });
            activateQuest(quests);
            quests.playerAvailable(player);
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "reset:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var completion = story.completion(player, QUEST_KEY).orElseThrow();
            var outcome = new ExecutionOutcome.Completed("out", java.util.Map.of());
            var journal = story.completionJournal(completion, graph, java.util.Set.of());
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, journal.begin(step, "first").toCompletableFuture().get());
            assertTrue(journal.complete(step, outcome, java.util.Map.of()).toCompletableFuture().get());
            assertEquals(QuestRuntime.Status.COMPLETED, quests.extensionState(player, QUEST_KEY).status());
            assertEquals(1, dispatched.size());

            var reset = story.reset("intent-quest-reset", null).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(new StoryStateDatabase.ResetOutcome(NAMESPACE, null, 1, 1), reset.outcome());
            assertFalse(story.isCompleted(player, QUEST_KEY));
            assertEquals(0, latchCount(database));
            assertEquals(0, StoryStateResetTest.count(database, "SELECT COUNT(*) FROM quest_completion_steps"));
            assertEquals(1, StoryStateResetTest.count(database,
                "SELECT COUNT(*) FROM story_state_reset_archive WHERE kind='completion'"));
            assertEquals(QuestRuntime.Status.ACTIVE, quests.extensionState(player, QUEST_KEY).status(), "the Quest can be played again");

            // The same deterministic causation and occurrence ids are fresh again.
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "reset:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertTrue(story.isCompleted(player, QUEST_KEY));
            assertEquals(1, latchCount(database));
            assertEquals(2, dispatched.size(), "the re-completion is dispatched, not taken for the old one");
            assertEquals(completion.occurrence(), dispatched.get(1).occurrence());
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, story.completionJournal(
                story.completion(player, QUEST_KEY).orElseThrow(), graph, java.util.Set.of())
                .begin(step, "first").toCompletableFuture().get(), "journal steps do not replay the earlier run");
            quests.close();
            story.close();
        }
    }

    @Test
    void activationPreparedBeforeAGlobalResetDoesNotRestoreItsLatch() throws Exception {
        Path database = temporaryDirectory.resolve("prepare-reset-latch.sqlite");
        UUID player = UUID.randomUUID();
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests);
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "prepared:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var definitions = story.currentActivation().snapshot().definitions();

            var prepared = story.prepareActivation(NAMESPACE, definitions);
            story.reset("intent-prepared", null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.activate(prepared);

            assertFalse(story.isCompleted(player, QUEST_KEY));
            assertEquals(new StoryState.ValueSnapshot(new StoryValues.BooleanValue(false), 0), story.valueFor(player, "story:done").orElseThrow());
            quests.close();
            story.close();
        }
    }

    @Test
    void aDispatchStartedBeforeAResetDoesNotSwallowTheReCompletion() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("stale-dispatch.sqlite"), executor, () -> false);
            activateVariables(story);
            List<CompletableFuture<QuestCompletionDispatcher.DispatchResult>> attempts = new CopyOnWriteArrayList<>();
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            quests.completionDispatcher(completion -> {
                var result = new CompletableFuture<QuestCompletionDispatcher.DispatchResult>();
                attempts.add(result);
                return result;
            });
            RuntimeResourceView quest = resource("plan:story:quest");
            JsonObject body = quest.body();
            JsonObject plan = body.getAsJsonObject("completionPlan");
            JsonObject action = new JsonObject();
            action.addProperty("key", "message");
            action.addProperty("nodeType", "action.message");
            action.addProperty("recoveryClass", "ephemeral");
            action.add("config", new JsonObject());
            plan.getAsJsonArray("actions").add(action);
            QuestCompletionTestSupport.withProgram(plan);
            var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(
                new RuntimeResourceView(quest.key(), quest.kind(), quest.schemaVersion(), body, quest.requiredCapabilities(), quest.assetHashes())));
            prepared.apply(); prepared.publish(); prepared.afterPublish();
            UUID player = UUID.randomUUID();
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "stale:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, attempts.size());

            story.reset("intent-stale", null).toCompletableFuture().get(5, TimeUnit.SECONDS);
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "stale:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals(1, attempts.size(), "the pre-reset run still holds the occurrence");

            attempts.getFirst().complete(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            assertEquals(2, attempts.size(), "the re-completion starts once the stale run settles");
            attempts.get(1).complete(QuestCompletionDispatcher.DispatchResult.ACCEPTED);
            quests.playerAvailable(player);
            assertEquals(2, attempts.size(), "and is then recorded as dispatched");
            quests.close();
            story.close();
        }
    }

    private static void activateVariables(StoryStateRuntime story) throws Exception {
        var prepared = new QuestVariableMaterializer(story).prepare(
            QuestCompletionTestSupport.context(), List.of(variable()));
        prepared.apply();
        prepared.publish(); prepared.afterPublish();
    }

    private static void activateQuest(QuestProjectionRuntime quests) throws Exception {
        activateQuest(quests, "plan:story:quest");
    }

    private static void activateQuest(QuestProjectionRuntime quests, String planId) throws Exception {
        var prepared = new QuestMaterializer(quests).prepare(
            QuestCompletionTestSupport.context(), List.of(resource(planId)));
        prepared.apply();
        prepared.publish(); prepared.afterPublish();
    }

    private static RuntimeResourceView variable() {
        JsonObject body = new JsonObject();
        body.addProperty("variableKey", "story:done");
        body.addProperty("storyNamespace", NAMESPACE);
        body.addProperty("type", "boolean");
        body.addProperty("scope", "player");
        body.addProperty("initialValue", false);
        return new RuntimeResourceView("direct:component/story:done", "variable", 1, body,
            List.of("story-state"), List.of());
    }

    private static RuntimeResourceView resource(String planId) {
        JsonObject body = new JsonObject();
        body.addProperty("questKey", QUEST_KEY);
        body.addProperty("storyNamespace", NAMESPACE);
        body.addProperty("publicAlias", "quest");
        body.addProperty("title", "Quest");
        body.add("activation", comparison(false));
        body.add("completion", comparison(true));
        body.add("objectives", new JsonArray());
        JsonObject plan = new JsonObject();
        plan.addProperty("schemaVersion", 1);
        plan.addProperty("planId", planId);
        plan.addProperty("questKey", QUEST_KEY);
        plan.addProperty("planVersion", 1);
        plan.addProperty("deploymentId", "flow-book");
        plan.add("graph", new JsonObject());
        plan.add("actions", new JsonArray());
        JsonArray capabilities = new JsonArray();
        capabilities.add("flow:quest-completion");
        plan.add("requiredCapabilities", capabilities);
        QuestCompletionTestSupport.withProgram(plan);
        body.add("completionPlan", plan);
        return new RuntimeResourceView("direct:component/story:quest", "quest", 4, body,
            List.of("quest-runtime", "story-state"), List.of());
    }

    private static int latchCount(Path database) {
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.createStatement();
             var rows = statement.executeQuery("SELECT COUNT(*) FROM quest_completion_latches")) {
            return rows.next() ? rows.getInt(1) : 0;
        } catch (Exception error) {
            throw new AssertionError(error);
        }
    }

    private static JsonObject comparison(boolean expected) {
        JsonObject condition = new JsonObject();
        condition.addProperty("op", "eq");
        JsonObject left = new JsonObject();
        left.addProperty("kind", "variable");
        left.addProperty("variableKey", "story:done");
        JsonObject right = new JsonObject();
        right.addProperty("kind", "literal");
        right.addProperty("value", expected);
        condition.add("left", left);
        condition.add("right", right);
        return condition;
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
