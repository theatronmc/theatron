package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;

import static org.junit.jupiter.api.Assertions.*;

final class QuestProjectionRuntimeTest {
    @TempDir Path temporaryDirectory;

    @Test
    void sequentialObjectivesIgnoreEarlyProgressAndRestoreTheUnlockedStep() throws Exception {
        Path database = temporaryDirectory.resolve("sequence.sqlite");
        UUID player = UUID.randomUUID();
        JsonObject body = killQuest("story:sequence", "sequence", 1).body();
        body.addProperty("objectiveMode", "sequential");
        JsonObject second = body.getAsJsonArray("objectives").get(0).getAsJsonObject().deepCopy();
        second.addProperty("key", "story:second"); second.addProperty("publicAlias", "second");
        second.addProperty("progressVariableKey", "story:second_kills");
        body.getAsJsonArray("objectives").add(second);
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), integer("story:kills", 0, 0, 10), integer("story:second_kills", 0, 0, 10)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            activateQuest(quests, resource("story:sequence", "quest", body));
            quests.playerAvailable(player);
            assertEquals(1, quests.projection(player).trackedQuest().orElseThrow().objectives().size());
            var extensionBefore = quests.extensionState(player, "story:sequence");
            assertEquals(QuestRuntime.Status.ACTIVE, extensionBefore.status());
            assertEquals(2, extensionBefore.objectives().size());
            assertTrue(extensionBefore.objectives().get(0).visible());
            assertFalse(extensionBefore.objectives().get(1).visible());
            assertThrows(UnsupportedOperationException.class, () -> extensionBefore.objectives().clear());
            var writes = new StoryWriteRuntime(story, () -> true,
                (who, key) -> !quests.blockedProgressVariables(who).contains(key));
            var premature = new com.apeyron.theatron.api.story.StoryWriteContract.Request(player,
                new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:variable.integer", "story:second_kills"),
                StoryState.MutationOperation.ADD, new StoryValues.IntegerValue(1));
            assertThrows(IllegalStateException.class, () -> writes.submit(premature));
            assertEquals(0, integer(story, player, "story:second_kills"));
            writes.close();
            quests.killed(player, "minecraft:zombie", "first-event");
            await(() -> integer(story, player, "story:kills") == 1);
            assertEquals(0, integer(story, player, "story:second_kills"));
            quests.close(); story.close();
        }
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), integer("story:kills", 0, 0, 10), integer("story:second_kills", 0, 0, 10)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            activateQuest(quests, resource("story:sequence", "quest", body));
            quests.playerAvailable(player);
            assertEquals(2, quests.projection(player).trackedQuest().orElseThrow().objectives().size());
            var extensionRestored = quests.extensionState(player, "story:sequence");
            assertTrue(extensionRestored.objectives().get(0).completed());
            assertTrue(extensionRestored.objectives().get(1).visible());
            assertFalse(extensionRestored.objectives().get(1).completed());
            quests.killed(player, "minecraft:zombie", "second-event");
            await(() -> integer(story, player, "story:second_kills") == 1);
            quests.close(); story.close();
        }
    }

    @Test
    void hiddenUnfinishedStepBlocksSuccessorsAndAnyOrderRemainsTheDefault() throws Exception {
        for (boolean sequential : List.of(false, true)) try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("hidden-" + sequential + ".sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), bool("story:visible", false), integer("story:kills", 0, 0, 10), integer("story:second_kills", 0, 0, 10)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            JsonObject body = killQuest("story:sequence", "sequence", 1).body();
            if (sequential) body.addProperty("objectiveMode", "sequential");
            JsonObject first = body.getAsJsonArray("objectives").get(0).getAsJsonObject();
            JsonObject second = first.deepCopy();
            first.add("visibleWhen", comparison("story:visible", "eq", true));
            second.addProperty("key", "story:second"); second.addProperty("publicAlias", "second"); second.addProperty("progressVariableKey", "story:second_kills");
            body.getAsJsonArray("objectives").add(second);
            activateQuest(quests, resource("story:sequence", "quest", body));
            UUID player = UUID.randomUUID(); quests.playerAvailable(player);
            assertEquals(sequential ? 0 : 1, quests.projection(player).trackedQuest().orElseThrow().objectives().size());
            assertEquals(sequential, quests.blockedProgressVariables(player).contains("story:second_kills"));
            quests.killed(player, "minecraft:zombie", "early");
            if (!sequential) await(() -> integer(story, player, "story:second_kills") == 1);
            assertEquals(0, integer(story, player, "story:kills"));
            assertEquals(sequential ? 0 : 1, integer(story, player, "story:second_kills"));
            quests.close(); story.close();
        }
    }

    @Test
    void rejectsUnknownModesAndSharedSequentialProgressBeforeActivation() throws Exception {
        QuestProjectionRuntime quests = new QuestProjectionRuntime(null, Runnable::run, ignored -> {});
        JsonObject body = killQuest("story:sequence", "sequence", 1).body();
        body.addProperty("objectiveMode", "random");
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> activateQuest(quests, resource("story:sequence", "quest", body)));
        body.addProperty("objectiveMode", "sequential");
        JsonObject second = body.getAsJsonArray("objectives").get(0).getAsJsonObject().deepCopy();
        second.addProperty("key", "story:second"); second.addProperty("publicAlias", "second");
        body.getAsJsonArray("objectives").add(second);
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> activateQuest(quests, resource("story:sequence", "quest", body)));
        assertTrue(quests.definitions().isEmpty());
    }

    @Test
    void materializesSidebarStylesAndRefreshesStyleOnlyChangesWithoutLifecycleTransitions() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("sidebar.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = conditionOnlyQuest("story:style", "style", comparison("story:accepted", "eq", true)).body();
            activateQuest(quests, resource("story:style", "quest", body));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);
            var before = quests.projection(player);
            var format = com.google.gson.JsonParser.parseString("""
                {"title":{"color":"#55FFFF","decorations":{"italic":true}},
                 "active":{"color":"#FFFFFF"},"completed":{"color":"#AAAAAA"},"progress":{"color":"#FFAA00"},
                 "titleGap":2,"objectiveGap":1,"bossBar":{"mode":"quest","color":"green"}}
                """).getAsJsonObject();
            body.add("sidebarFormat", format);
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);
            activateQuest(quests, resource("story:style", "quest", body));
            var after = quests.projection(player);
            assertTrue(after.revision() > before.revision());
            assertEquals("#55FFFF", after.trackedQuest().orElseThrow().sidebarFormat().title().color());
            assertEquals(2, after.trackedQuest().orElseThrow().sidebarFormat().titleGap());
            assertEquals(1, after.trackedQuest().orElseThrow().sidebarFormat().objectiveGap());
            assertEquals("quest", after.trackedQuest().orElseThrow().sidebarFormat().bossBar().mode());
            assertTrue(updates.stream().allMatch(update -> update.transitions().isEmpty()));
            for (String invalid : List.of("-1", "4", "1.5", "\"2\"", "null")) {
                format.add("titleGap", com.google.gson.JsonParser.parseString(invalid));
                assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
                    () -> new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(resource("story:style", "quest", body))));
                assertEquals(after, quests.projection(player));
            }
            format.addProperty("titleGap", 2);
            format.getAsJsonObject("title").addProperty("color", "red");
            assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
                () -> new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(resource("story:style", "quest", body))));
            assertEquals(after, quests.projection(player));
        }
    }

    @Test
    void pagesKnownCachedPlayersInStableOrderWithoutReturningUnavailablePlayers() {
        QuestProjectionRuntime quests = new QuestProjectionRuntime(null, Runnable::run, ignored -> {});
        UUID first = new UUID(0, 1);
        UUID second = new UUID(0, 2);
        UUID third = new UUID(0, 3);
        quests.playerAvailable(third);
        quests.playerAvailable(first);
        quests.playerAvailable(second);

        assertEquals(List.of(first, second), quests.cachedPlayerIdsAfter(null, 2));
        quests.playerUnavailable(second);

        assertEquals(List.of(third), quests.cachedPlayerIdsAfter(first, 2));
    }

    @Test
    void publishesQuestTitleForLiveActivationAndCompletionTransitions() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("lifecycle-updates.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", false), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);
            activateQuest(quests, conditionOnlyQuest("story:live", "live", "Live Quest Title",
                comparison("story:accepted", "eq", true)));
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);

            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "activate-live"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(1, updates.size());
            assertEquals(1, updates.getFirst().transitions().size());
            QuestRuntime.Transition activation = updates.getFirst().transitions().getFirst();
            assertEquals(player, updates.getFirst().playerId());
            assertEquals("Live Quest Title", activation.title());
            assertEquals(QuestRuntime.Status.INACTIVE, activation.from());
            assertEquals(QuestRuntime.Status.ACTIVE, activation.to());

            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete-live"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(2, updates.size());
            assertEquals(1, updates.get(1).transitions().size());
            QuestRuntime.Transition completion = updates.get(1).transitions().getFirst();
            assertEquals("Live Quest Title", completion.title());
            assertEquals(QuestRuntime.Status.ACTIVE, completion.from());
            assertEquals(QuestRuntime.Status.COMPLETED, completion.to());
        }
    }

    @Test
    void publishesObjectiveTransitionsForUntrackedQuestAndFinalObjective() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("objective-events.sqlite"), executor, () -> false);
            activateVariables(story, List.of(
                bool("story:accepted", true), bool("story:done", false), integer("story:kills", 0, 0, 10)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject finalQuest = killQuest("story:first", "first", 1).body();
            finalQuest.add("completion", comparison("story:kills", "gte", 1));
            RuntimeResourceView untrackedFinal = resource("story:first", "quest", finalQuest);
            RuntimeResourceView trackedLong = killQuest("story:second", "second", 5);
            activateQuests(quests, List.of(untrackedFinal, trackedLong));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);

            quests.killed(player, "minecraft:zombie", "objective-event");
            await(() -> integer(story, player, "story:kills") == 1);

            List<QuestRuntime.ObjectiveTransition> transitions = updates.stream()
                .flatMap(update -> update.objectiveTransitions().stream()).toList();
            assertEquals(2, transitions.size());
            QuestRuntime.ObjectiveTransition completed = transitions.stream()
                .filter(item -> item.questKey().equals("story:first")).findFirst().orElseThrow();
            assertEquals(0, completed.previousProgress());
            assertEquals(1, completed.progress());
            assertFalse(completed.previousCompleted());
            assertTrue(completed.completed());
            QuestRuntime.ObjectiveTransition progress = transitions.stream()
                .filter(item -> item.questKey().equals("story:second")).findFirst().orElseThrow();
            assertEquals(1, progress.progress());
            assertFalse(progress.completed());
        }
    }

    @Test
    void publishesRefreshesWithoutLifecycleTransitionsForInitialAndUnchangedRebuilds() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("rebuild-updates.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            UUID player = UUID.randomUUID();
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);

            quests.playerAvailable(player);
            activateQuest(quests, conditionOnlyQuest("story:rebuild", "rebuild", comparison("story:accepted", "eq", true)));
            quests.playerAvailable(player);

            assertEquals(3, updates.size());
            assertTrue(updates.stream().allMatch(update -> update.playerId().equals(player)));
            assertTrue(updates.stream().allMatch(update -> update.transitions().isEmpty()));
            assertTrue(updates.get(1).projection().trackedQuest().isPresent());
            assertEquals(updates.get(1).projection().revision(), updates.get(2).projection().revision());
        }
    }

    @Test
    void suppressesInitialExternalTransitionsAfterPlayersBecomeAvailable() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("external-join-baseline.sqlite"), executor, () -> false);
            activateVariables(story, List.of());
            ExternalStatuses statuses = externalStatuses(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, externalStatusQuest("story:external", "external"));
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);
            UUID active = UUID.randomUUID();
            UUID completed = UUID.randomUUID();
            statuses.completed().add(completed);

            quests.playerAvailable(active);
            quests.playerAvailable(completed);
            quests.refreshExternalValues();

            assertTrue(updates.stream().allMatch(update -> update.transitions().isEmpty()));
            assertEquals("story:external", quests.cachedProjection(active).orElseThrow().trackedQuest().orElseThrow().key());
            assertTrue(quests.cachedProjection(completed).orElseThrow().trackedQuest().isEmpty());

            statuses.active().set(false);
            quests.refreshExternalValues();

            List<QuestRuntime.Transition> transitions = updates.stream().flatMap(update -> update.transitions().stream()).toList();
            assertEquals(List.of(new QuestRuntime.Transition("story:external", "external",
                QuestRuntime.Status.ACTIVE, QuestRuntime.Status.INACTIVE)), transitions);
        }
    }

    @Test
    void suppressesInitialExternalTransitionsAfterDefinitionsActivate() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("external-definition-baseline.sqlite"), executor, () -> false);
            activateVariables(story, List.of());
            ExternalStatuses statuses = externalStatuses(story);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            UUID active = UUID.randomUUID();
            UUID completed = UUID.randomUUID();
            statuses.completed().add(completed);
            quests.playerAvailable(active);
            quests.playerAvailable(completed);
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);

            activateQuest(quests, externalStatusQuest("story:external", "external"));
            quests.refreshExternalValues();

            assertTrue(updates.stream().allMatch(update -> update.transitions().isEmpty()));
            assertEquals("story:external", quests.cachedProjection(active).orElseThrow().trackedQuest().orElseThrow().key());
            assertTrue(quests.cachedProjection(completed).orElseThrow().trackedQuest().isEmpty());

            statuses.active().set(false);
            quests.refreshExternalValues();

            List<QuestRuntime.Transition> transitions = updates.stream().flatMap(update -> update.transitions().stream()).toList();
            assertEquals(List.of(new QuestRuntime.Transition("story:external", "external",
                QuestRuntime.Status.ACTIVE, QuestRuntime.Status.INACTIVE)), transitions);
        }
    }

    @Test
    void publishesSimultaneousTransitionsInAuthoredQuestOrder() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("transition-order.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", false), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuests(quests, List.of(
                conditionOnlyQuest("story:third", "third", comparison("story:accepted", "eq", true)),
                conditionOnlyQuest("story:first", "first", comparison("story:accepted", "eq", true)),
                conditionOnlyQuest("story:second", "second", comparison("story:accepted", "eq", true))));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.subscribe(updates::add);

            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "activate-all"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals(List.of("story:third", "story:first", "story:second"),
                updates.getFirst().transitions().stream().map(QuestRuntime.Transition::questKey).toList());
        }
    }

    @Test
    void rebuildsAlreadyKnownPlayersWhenQuestDefinitionsActivate() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("activation-rebuild.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            activateQuest(quests, conditionOnlyQuest("story:known", "known", comparison("story:accepted", "eq", true)));

            assertEquals("story:known", quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().key());
        }
    }

    @Test
    void serverScopedChangesRefreshEveryKnownPlayerProjection() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("server-refresh.sqlite"), executor, () -> false);
            activateVariables(story, List.of(serverBool("story:open", false), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, conditionOnlyQuest("story:server", "server", comparison("story:open", "eq", true)));
            UUID first = UUID.randomUUID();
            UUID second = UUID.randomUUID();
            quests.playerAvailable(first);
            quests.playerAvailable(second);

            story.mutate(new StoryState.Mutation(first, "story:open", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "open-server"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);

            assertEquals("story:server", quests.cachedProjection(first).orElseThrow().trackedQuest().orElseThrow().key());
            assertEquals("story:server", quests.cachedProjection(second).orElseThrow().trackedQuest().orElseThrow().key());
        }
    }

    @Test
    void refreshesExternalBackedProjectionsAwayFromTheCachedReadPath() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("external-refresh.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:done", false)));
            AtomicReference<String> value = new AtomicReference<>("false");
            AtomicInteger reads = new AtomicInteger();
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
                (playerId, token) -> { reads.incrementAndGet(); return value.get(); });
            external.activate(Map.of("external:ready", new ExternalValueRuntime.Definition(
                "external:ready", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%ready%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, conditionOnlyQuest("story:external", "external", externalComparison("external:ready", true)));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);
            assertEquals(0, reads.get());
            assertTrue(quests.cachedProjection(player).orElseThrow().trackedQuest().isEmpty());

            value.set("true");
            quests.refreshExternalValues();

            assertTrue(reads.get() > 0);
            assertEquals("story:external", quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().key());
            quests.playerUnavailable(player);
            assertTrue(quests.cachedProjection(player).isEmpty());
        }
    }

    @Test
    void externalRefreshReportsOnePlayerFailureAndContinuesTheBoundedQueue() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("external-failure.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:done", false)));
            UUID failing = UUID.randomUUID();
            UUID healthy = UUID.randomUUID();
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
                (playerId, token) -> {
                    if (playerId.equals(failing)) throw new IllegalStateException("provider unavailable");
                    return "true";
                });
            external.activate(Map.of("external:ready", new ExternalValueRuntime.Definition(
                "external:ready", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%ready%")));
            story.externalValues(external);
            AtomicReference<Throwable> failure = new AtomicReference<>();
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, failure::set);
            activateQuest(quests, conditionOnlyQuest("story:external", "external", externalComparison("external:ready", true)));
            quests.playerAvailable(failing);
            quests.playerAvailable(healthy);

            quests.refreshExternalValues();

            assertEquals("provider unavailable", failure.get().getMessage());
            assertEquals("story:external", quests.cachedProjection(healthy).orElseThrow()
                .trackedQuest().orElseThrow().key());
        }
    }

    @Test
    void eventEligibilityUsesExternalDefaultsWithoutResolvingPapi() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("event-external.sqlite"), executor, () -> false);
            AtomicInteger reads = new AtomicInteger();
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
                (playerId, token) -> { reads.incrementAndGet(); return "true"; });
            external.activate(Map.of("external:ready", new ExternalValueRuntime.Definition(
                "external:ready", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%ready%")));
            story.externalValues(external);

            assertFalse(QuestConditionEvaluator.evaluateWithoutExternalReads(
                story, UUID.randomUUID(), externalComparison("external:ready", true)));
            assertEquals(0, reads.get());
            story.close();
        }
    }

    @Test
    void localQuestRefreshesWithoutOverwritingExternalBackedQuestState() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("mixed-external.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", false), bool("story:done", false)));
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
                (playerId, token) -> "true");
            external.activate(Map.of("external:ready", new ExternalValueRuntime.Definition(
                "external:ready", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%ready%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(
                conditionOnlyQuest("story:external", "external", externalComparison("external:ready", true)),
                conditionOnlyQuest("story:local", "local", comparison("story:accepted", "eq", true))));
            prepared.apply(); prepared.publish(); prepared.afterPublish();
            UUID player = UUID.randomUUID();
            assertEquals("story:external", quests.projection(player).trackedQuest().orElseThrow().key());

            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "activate-local")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals("story:local", quests.cachedProjection(player).orElseThrow().trackedQuest().orElseThrow().key());
            story.close();
        }
    }

    @Test
    void incrementsOneSharedKillVariableOncePerEventAndUsesTheGreatestTarget() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("shared-kills.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", false), bool("story:done", false), integer("story:kills", 0, 0, 20)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(
                killQuest("story:short", "short", 5, "minecraft:zombie"),
                killQuest("story:long", "long", 20, "minecraft:skeleton")));
            prepared.apply(); prepared.publish(); prepared.afterPublish();
            UUID player = UUID.randomUUID();
            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "accept-shared")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            for (int index = 1; index <= 10; index++) {
                quests.killed(player, "minecraft:zombie", "shared-" + index);
                int expected = index;
                await(() -> integer(story, player, "story:kills") == expected);
            }
            assertEquals(10, integer(story, player, "story:kills"));
            assertEquals("Kill zombies 10/20", quests.objectiveLine(player, "long", "kills").orElseThrow());
        }
    }

    @Test
    void resolvesVariableProgressWithLiteralTargetAsAnIndependentDisplayOfTheCompletionCondition() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-literal.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), bool("story:collected", false),
                integer("story:terra-raccolta", 0, 0, 20)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            JsonObject body = conditionProgressQuest("story:raccolta", "raccolta", "Raccogli terra {value}/{target}",
                comparison("story:collected", "eq", true),
                progressField(variableOperand("story:terra-raccolta"), literalOperand(10))).body();
            JsonObject compact = body.getAsJsonArray("objectives").get(0).getAsJsonObject().deepCopy();
            compact.addProperty("key", "story:raccolta_compact"); compact.addProperty("publicAlias", "compact");
            compact.addProperty("display", "Raccogli terra");
            body.getAsJsonArray("objectives").add(compact);
            activateQuest(quests, resource("story:raccolta", "quest", body));
            UUID player = UUID.randomUUID();
            List<QuestRuntime.ProjectionUpdate> updates = new CopyOnWriteArrayList<>();
            quests.playerAvailable(player);
            quests.subscribe(updates::add);

            story.mutate(new StoryState.Mutation(player, "story:terra-raccolta", StoryState.MutationOperation.ADD,
                new StoryValues.IntegerValue(3), "gather-1")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            List<QuestRuntime.ObjectiveLine> lines = quests.projection(player).trackedQuest().orElseThrow().objectives();
            QuestRuntime.ObjectiveLine tokenLine = lines.stream().filter(line -> line.key().equals("story:raccolta_obj")).findFirst().orElseThrow();
            QuestRuntime.ObjectiveLine compactLine = lines.stream().filter(line -> line.key().equals("story:raccolta_compact")).findFirst().orElseThrow();
            assertEquals("Raccogli terra 3/10", tokenLine.text());
            assertFalse(tokenLine.automaticProgress());
            assertFalse(tokenLine.completed());
            assertEquals(3, tokenLine.current());
            assertEquals(10, tokenLine.target());
            assertTrue(compactLine.automaticProgress());
            assertEquals(3, compactLine.current());
            assertEquals(10, compactLine.target());
            assertEquals("Raccogli terra · 3/10", compactLine.line());
            assertEquals(0.3, QuestRuntime.objectiveProgress(tokenLine), 1e-9);
            assertEquals(0.3, quests.projection(player).trackedQuest().orElseThrow().overallProgress(), 1e-9);

            story.mutate(new StoryState.Mutation(player, "story:terra-raccolta", StoryState.MutationOperation.ADD,
                new StoryValues.IntegerValue(7), "gather-2")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            QuestRuntime.ObjectiveLine atTarget = quests.projection(player).trackedQuest().orElseThrow().objectives().stream()
                .filter(line -> line.key().equals("story:raccolta_obj")).findFirst().orElseThrow();
            assertEquals(10, atTarget.current());
            assertFalse(atTarget.completed());

            // An ObjectiveTransition is published on EVERY increment, not just the first.
            List<QuestRuntime.ObjectiveTransition> raccoltaTransitions = updates.stream()
                .flatMap(update -> update.objectiveTransitions().stream())
                .filter(transition -> transition.objectiveKey().equals("story:raccolta_obj")).toList();
            assertEquals(2, raccoltaTransitions.size());
            QuestRuntime.ObjectiveTransition firstIncrement = raccoltaTransitions.get(0);
            assertEquals(0, firstIncrement.previousProgress());
            assertEquals(3, firstIncrement.progress());
            assertFalse(firstIncrement.completed());
            QuestRuntime.ObjectiveTransition secondIncrement = raccoltaTransitions.get(1);
            assertEquals(3, secondIncrement.previousProgress());
            assertEquals(10, secondIncrement.progress());
            assertFalse(secondIncrement.completed());

            story.mutate(new StoryState.Mutation(player, "story:collected", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "flag-complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            QuestRuntime.ObjectiveLine completedLine = quests.projection(player).trackedQuest().orElseThrow().objectives().stream()
                .filter(line -> line.key().equals("story:raccolta_obj")).findFirst().orElseThrow();
            assertTrue(completedLine.completed());
            assertEquals("✓ Raccogli terra 10/10", completedLine.line());
        }
    }

    @Test
    void updatesTheDisplayedTargetWhenItsBackingVariableChanges() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-variable-target.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false),
                integer("story:terra-raccolta", 4, 0, 50), integer("story:terra-target", 10, 1, 50)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            JsonObject body = conditionProgressQuest("story:raccolta", "raccolta", "Raccogli terra {value}/{target}",
                comparison("story:done", "eq", true),
                progressField(variableOperand("story:terra-raccolta"), variableOperand("story:terra-target"))).body();
            activateQuest(quests, resource("story:raccolta", "quest", body));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            QuestRuntime.ObjectiveLine before = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra 4/10", before.text());

            story.mutate(new StoryState.Mutation(player, "story:terra-target", StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(20), "retarget")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            QuestRuntime.ObjectiveLine after = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra 4/20", after.text());
            assertEquals(4, after.current());
            assertEquals(20, after.target());
        }
    }

    @Test
    void clampsNegativeCountToZeroAndHidesTheCountForATargetBelowOne() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-clamp.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false),
                integer("story:terra-raccolta", 0, -10, 50), integer("story:terra-target", 10, -10, 50)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            JsonObject body = conditionProgressQuest("story:raccolta", "raccolta", "Raccogli terra {value}/{target}",
                comparison("story:done", "eq", true),
                progressField(variableOperand("story:terra-raccolta"), variableOperand("story:terra-target"))).body();
            activateQuest(quests, resource("story:raccolta", "quest", body));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            story.mutate(new StoryState.Mutation(player, "story:terra-raccolta", StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(-5), "negative")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            QuestRuntime.ObjectiveLine negative = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra 0/10", negative.text());

            story.mutate(new StoryState.Mutation(player, "story:terra-target", StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(0), "zero-target")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            QuestRuntime.ObjectiveLine line = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra", line.text());
            assertFalse(line.automaticProgress());
            assertEquals(0, line.current());
            assertEquals(1, line.target());
        }
    }

    @Test
    void resolvesExternalProgressAsZeroWhenReadsAreDisallowedOrResolutionFailsAndUpdatesAfterARefresh() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-external.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            AtomicReference<String> value = new AtomicReference<>("garbage");
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
                (playerId, token) -> value.get());
            external.activate(Map.of("external:terra", new ExternalValueRuntime.Definition(
                "external:terra", StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER, "%terra%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = conditionProgressQuest("story:raccolta", "raccolta", "Raccogli terra {value}/{target}",
                comparison("story:done", "eq", true),
                progressField(externalOperand("external:terra"), literalOperand(10))).body();
            activateQuest(quests, resource("story:raccolta", "quest", body));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            QuestRuntime.ObjectiveLine beforeReads = quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra 0/10", beforeReads.text());
            assertEquals(0, beforeReads.current());

            quests.refreshExternalValues();
            QuestRuntime.ObjectiveLine stillFailing = quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals(0, stillFailing.current());

            value.set("7");
            quests.refreshExternalValues();
            QuestRuntime.ObjectiveLine resolved = quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals(7, resolved.current());
            assertEquals("Raccogli terra 7/10", resolved.text());
        }
    }

    @Test
    void treatsAnUnresolvedExternalTargetAsNoProgressInsteadOfAFalseCompleteBossBar() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-external-target.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), bool("story:target-reached", false),
                integer("story:terra-raccolta", 3, 0, 50)));
            AtomicReference<String> value = new AtomicReference<>("%target%"); // equals its own token: an unresolved read
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
                (playerId, token) -> value.get());
            external.activate(Map.of("external:terra-target", new ExternalValueRuntime.Definition(
                "external:terra-target", StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER, "%target%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = conditionProgressQuest("story:raccolta-target", "raccolta-target", "Raccogli {value}/{target}",
                comparison("story:target-reached", "eq", true),
                progressField(variableOperand("story:terra-raccolta"), externalOperand("external:terra-target"))).body();
            activateQuest(quests, resource("story:raccolta-target", "quest", body));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            // Before the first refresh (external reads disallowed): no progress, not a false 3/1.
            QuestRuntime.ObjectiveLine beforeRefresh = quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals(0, beforeRefresh.current());
            assertEquals(1, beforeRefresh.target());
            assertEquals("Raccogli", beforeRefresh.text());
            assertFalse(beforeRefresh.completed());
            assertEquals(0.0, QuestRuntime.objectiveProgress(beforeRefresh), 1e-9);

            // A refresh where the provider still fails to resolve the target: still no progress.
            quests.refreshExternalValues();
            QuestRuntime.ObjectiveLine stillFailing = quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli", stillFailing.text());
            assertEquals(0, stillFailing.current());
            assertEquals(1, stillFailing.target());
            assertFalse(stillFailing.completed());
            assertEquals(0.0, QuestRuntime.objectiveProgress(stillFailing), 1e-9);

            // Once the target resolves, the Variable count reappears alongside it.
            value.set("10");
            quests.refreshExternalValues();
            QuestRuntime.ObjectiveLine resolved = quests.cachedProjection(player).orElseThrow()
                .trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals(3, resolved.current());
            assertEquals(10, resolved.target());
            assertEquals("Raccogli 3/10", resolved.text());
            assertFalse(resolved.completed());

            // Completion still comes from completedWhen, independent of the progress numbers.
            story.mutate(new StoryState.Mutation(player, "story:target-reached", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "flag-complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            QuestRuntime.ObjectiveLine completedLine = quests.projection(player).trackedQuest().orElseThrow().objectives().stream()
                .filter(line -> line.key().equals("story:raccolta-target_obj")).findFirst().orElseThrow();
            assertTrue(completedLine.completed());
            assertEquals(3, completedLine.current());
            assertEquals(10, completedLine.target());
        }
    }

    @Test
    void hidesTheCountWithoutThrowingWhenTheProgressOperandIsMissingOrNotAnIntegerAndWarnsOncePerActivation() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-fallback.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            List<Throwable> failures = new CopyOnWriteArrayList<>();
            List<String> warnings = new CopyOnWriteArrayList<>();
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, failures::add,
                ignored -> null, () -> null, warnings::add);
            RuntimeResourceView progressQuest = resource("story:raccolta", "quest",
                conditionProgressQuest("story:raccolta", "raccolta", "Raccogli terra {value}/{target}",
                    comparison("story:done", "eq", true),
                    progressField(variableOperand("story:accepted"), literalOperand(10))).body());
            activateQuest(quests, progressQuest);

            UUID first = UUID.randomUUID();
            UUID second = UUID.randomUUID();
            quests.playerAvailable(first);
            QuestRuntime.ObjectiveLine line = quests.projection(first).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra", line.text());
            assertFalse(line.automaticProgress());
            assertEquals(0, line.current());
            assertEquals(1, line.target());
            assertFalse(line.completed());
            assertEquals(1, warnings.size());
            assertTrue(failures.isEmpty());

            quests.playerAvailable(second);
            assertEquals(1, warnings.size());

            activateQuest(quests, progressQuest);
            assertEquals(2, warnings.size());
            quests.playerAvailable(UUID.randomUUID());
            assertEquals(2, warnings.size());
            assertTrue(failures.isEmpty());
        }
    }

    @Test
    void showsNoCountWhenNoProgressIsChosen() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-none.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), bool("story:step", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            activateQuest(quests, conditionProgressQuest("story:raccolta", "raccolta", "Raccogli terra ({value}/{target})",
                comparison("story:step", "eq", true), null));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            QuestRuntime.ObjectiveLine active = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raccogli terra", active.text());
            assertEquals("Raccogli terra", active.line());
            assertFalse(active.automaticProgress());

            story.mutate(new StoryState.Mutation(player, "story:step", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "step")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            QuestRuntime.ObjectiveLine completed = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertTrue(completed.completed());
            assertEquals("✓ Raccogli terra", completed.line());
        }
    }

    @Test
    void removesOnlyTheCountFromTheDisplayText() {
        java.util.function.Function<String, String> strip = display -> QuestProjectionRuntime.withoutCount(
            new QuestDefinition.ConditionObjective("objective:x", "x", "Nome obiettivo", display, null, new JsonObject(), null));
        assertEquals("Raccogli terra", strip.apply("Raccogli terra {value}/{target}"));
        assertEquals("Raccogli terra", strip.apply("Raccogli terra ({value}/{target})"));
        assertEquals("Raccogli terra", strip.apply("Raccogli terra · {value} di {target}"));
        assertEquals("zombie uccisi", strip.apply("{value}/{target} zombie uccisi"));
        assertEquals("Hai monete", strip.apply("Hai {value} monete"));
        assertEquals("Nome obiettivo", strip.apply("{value}/{target}"));
        assertEquals("Parla con Elara", strip.apply("Parla con Elara"));
    }

    @Test
    void parsesProgressWithVariableCurrentAndLiteralOrVariableOrExternalTargets() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-happy.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false),
                integer("story:terra-raccolta", 0, 0, 100), integer("story:terra-target", 10, 1, 100)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            for (JsonObject target : List.of(literalOperand(10), variableOperand("story:terra-target"), externalOperand("external:terra-target"))) {
                JsonObject body = conditionProgressQuest("story:progress-happy", "progress-happy", "Raccogli {value}/{target}",
                    comparison("story:done", "eq", true), progressField(variableOperand("story:terra-raccolta"), target)).body();
                activateQuest(quests, resource("story:progress-happy", "quest", body));
                QuestDefinition.ConditionObjective objective = (QuestDefinition.ConditionObjective) quests.definitions()
                    .get("story:progress-happy").objectives().getFirst();
                assertNotNull(objective.progress());
            }
        }
    }

    @Test
    void rejectsProgressOnAnObjectiveThatIsNotACondition() throws Exception {
        QuestProjectionRuntime quests = new QuestProjectionRuntime(null, Runnable::run, ignored -> {});
        JsonObject killBody = killQuest("story:progress-kill", "progress-kill", 5).body();
        killBody.getAsJsonArray("objectives").get(0).getAsJsonObject()
            .add("progress", progressField(variableOperand("story:kills"), literalOperand(5)));
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> activateQuest(quests, resource("story:progress-kill", "quest", killBody)));
        assertTrue(quests.definitions().isEmpty());
    }

    @Test
    void rejectsUnknownProgressFieldsAndALiteralCurrentOperand() throws Exception {
        QuestProjectionRuntime quests = new QuestProjectionRuntime(null, Runnable::run, ignored -> {});

        JsonObject unknownTopLevel = progressField(variableOperand("story:terra"), literalOperand(10));
        unknownTopLevel.addProperty("extra", true);
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> activateQuest(quests, conditionProgressQuest("story:progress-unknown", "progress-unknown",
                "Raccogli {value}/{target}", comparison("story:done", "eq", true), unknownTopLevel)));

        JsonObject unknownCurrentKey = variableOperand("story:terra");
        unknownCurrentKey.addProperty("extra", true);
        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> activateQuest(quests, conditionProgressQuest("story:progress-unknown2", "progress-unknown2",
                "Raccogli {value}/{target}", comparison("story:done", "eq", true),
                progressField(unknownCurrentKey, literalOperand(10)))));

        assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
            () -> activateQuest(quests, conditionProgressQuest("story:progress-literal-current", "progress-literal-current",
                "Raccogli {value}/{target}", comparison("story:done", "eq", true),
                progressField(literalOperand(3), literalOperand(10)))));

        assertTrue(quests.definitions().isEmpty());
    }

    @Test
    void rejectsATargetLiteralOutOfRangeOrNotAnInteger() throws Exception {
        QuestProjectionRuntime quests = new QuestProjectionRuntime(null, Runnable::run, ignored -> {});
        for (JsonObject badTarget : List.of(literalOperand(0), literalOperand(1_000_001), nonIntegerLiteralOperand(), fractionalLiteralOperand())) {
            assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
                () -> activateQuest(quests, conditionProgressQuest("story:progress-bad-target", "progress-bad-target",
                    "Raccogli {value}/{target}", comparison("story:done", "eq", true),
                    progressField(variableOperand("story:terra"), badTarget))));
        }
        assertTrue(quests.definitions().isEmpty());
    }

    @Test
    void aV4BodyWithoutProgressParsesExactlyAsBeforeWithNoAutomaticSuffixOnAPlainConditionObjective() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-none.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            JsonObject body = conditionOnlyQuest("story:plain", "plain", comparison("story:accepted", "eq", true)).body();
            JsonArray objectives = new JsonArray();
            objectives.add(objective("story:plain_obj", "condition", "Raggiungi l'accampamento", item ->
                item.add("completedWhen", comparison("story:done", "eq", true))));
            body.add("objectives", objectives);
            activateQuest(quests, resource("story:plain", "quest", body));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            QuestDefinition definition = quests.definitions().get("story:plain");
            QuestDefinition.ConditionObjective plainObjective = (QuestDefinition.ConditionObjective) definition.objectives().getFirst();
            assertNull(plainObjective.progress());

            QuestRuntime.ObjectiveLine line = quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Raggiungi l'accampamento", line.text());
            assertEquals(0, line.current());
            assertEquals(1, line.target());
            assertFalse(line.automaticProgress());
            assertFalse(line.completed());
        }
    }

    @Test
    void progressOperandsJoinDependenciesAndExternalDependenciesButNeverCompletionExternalDependencies() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("progress-deps.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false),
                integer("story:terra-target", 10, 1, 100)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = conditionProgressQuest("story:progress-deps", "progress-deps", "Raccogli {value}/{target}",
                comparison("story:done", "eq", true),
                progressField(externalOperand("external:terra"), variableOperand("story:terra-target"))).body();
            activateQuest(quests, resource("story:progress-deps", "quest", body));

            QuestDefinition definition = quests.definitions().get("story:progress-deps");
            assertTrue(definition.dependencies().contains("story:terra-target"));
            assertTrue(definition.externalDependencies().contains("external:terra"));
            assertFalse(definition.completionExternalDependencies().contains("external:terra"));
        }
    }

    @Test
    void addsCompactKillProgressWhenTheAuthorDidNotWriteTokensAndKeepsItPerPlayer() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("player-kill-display.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), integer("story:kills", 0, 0, 10)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject quest = killQuest("story:zombies", "zombies", 10).body();
            quest.getAsJsonArray("objectives").get(0).getAsJsonObject().addProperty("display", "Sconfiggi gli zombie");
            activateQuest(quests, resource("story:zombies", "quest", quest));
            UUID ada = UUID.randomUUID();
            UUID luca = UUID.randomUUID();
            quests.playerAvailable(ada);
            quests.playerAvailable(luca);

            for (int index = 0; index < 3; index++) quests.killed(ada, "minecraft:zombie", "ada-" + index);
            for (int index = 0; index < 8; index++) quests.killed(luca, "minecraft:zombie", "luca-" + index);
            await(() -> integer(story, ada, "story:kills") == 3 && integer(story, luca, "story:kills") == 8);
            awaitFirstObjective(quests, ada, line -> line.current() == 3);
            awaitFirstObjective(quests, luca, line -> line.current() == 8);

            QuestRuntime.ObjectiveLine adaLine = quests.projection(ada).trackedQuest().orElseThrow().objectives().getFirst();
            QuestRuntime.ObjectiveLine lucaLine = quests.projection(luca).trackedQuest().orElseThrow().objectives().getFirst();
            assertEquals("Sconfiggi gli zombie", adaLine.text());
            assertEquals(3, adaLine.current());
            assertEquals(10, adaLine.target());
            assertTrue(adaLine.automaticProgress());
            assertEquals("Sconfiggi gli zombie · 3/10", adaLine.line());
            assertEquals("Sconfiggi gli zombie", lucaLine.text());
            assertEquals(8, lucaLine.current());
            assertEquals(10, lucaLine.target());
            assertTrue(lucaLine.automaticProgress());
            assertEquals("Sconfiggi gli zombie · 8/10", lucaLine.line());
        }
    }

    @Test
    void acceptsAPlayerFacingCompletionLineForAQuestWithoutObjectives() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("completion-display.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = conditionOnlyQuest(
                "story:escape", "escape", comparison("story:accepted", "eq", true)).body();
            body.addProperty("completionDisplay", "Raggiungi il rifugio prima dell'alba");

            activateQuest(quests, resource("story:escape", "quest", body));

            QuestRuntime.TrackedQuest tracked = quests.projection(UUID.randomUUID()).trackedQuest().orElseThrow();
            assertEquals(java.util.Optional.of("Raggiungi il rifugio prima dell'alba"), tracked.completionDisplay());
            assertTrue(tracked.objectives().isEmpty());
        }
    }

    @Test
    void doesNotUseTheZeroObjectiveFallbackWhenAuthoredObjectivesAreMerelyHidden() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("hidden-objective-fallback.sqlite"), executor, () -> false);
            activateVariables(story, List.of(
                bool("story:accepted", true), bool("story:done", false), bool("story:visible", false),
                integer("story:kills", 0, 0, 10)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            JsonObject body = killQuest("story:hidden", "hidden", 10).body();
            body.addProperty("completionDisplay", "Testo che non deve sostituire un obiettivo nascosto");
            body.getAsJsonArray("objectives").get(0).getAsJsonObject()
                .add("visibleWhen", comparison("story:visible", "eq", true));

            activateQuest(quests, resource("story:hidden", "quest", body));

            QuestRuntime.TrackedQuest tracked = quests.projection(UUID.randomUUID()).trackedQuest().orElseThrow();
            assertTrue(tracked.objectives().isEmpty());
            assertTrue(tracked.completionDisplay().isEmpty());
        }
    }

    @Test
    void capsABurstOfKillEventsAtTheGreatestSubscribedTarget() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("burst-kills.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", true), bool("story:done", false), integer("story:kills", 0, 0, 20)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, killQuest("story:burst", "burst", 5));
            UUID player = UUID.randomUUID();
            quests.playerAvailable(player);

            for (int index = 0; index < 20; index++) {
                quests.killed(player, "minecraft:zombie", "burst-" + index);
            }

            await(() -> integer(story, player, "story:kills") >= 5);
            Thread.sleep(100);
            assertEquals(5, integer(story, player, "story:kills"));
        }
    }

    @Test
    void ignoresAnEntityFilterWhoseQuestIsNotSubscribed() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("mixed-subscriptions.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", false), bool("story:inactive", false), bool("story:done", false), integer("story:kills", 0, 0, 20)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(
                killQuest("story:zombies", "zombies", 5, "minecraft:zombie", "story:accepted"),
                killQuest("story:skeletons", "skeletons", 20, "minecraft:skeleton", "story:inactive")));
            prepared.apply(); prepared.publish(); prepared.afterPublish();
            UUID player = UUID.randomUUID();
            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "accept-zombies")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            quests.killed(player, "minecraft:skeleton", "inactive-filter");
            Thread.sleep(50);
            assertEquals(0, integer(story, player, "story:kills"));
            quests.killed(player, "minecraft:zombie", "active-filter");
            await(() -> integer(story, player, "story:kills") == 1);
        }
    }

    @Test
    void derivesLifecycleAndIndexesKillNpcAndRegionObjectives() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("quest.sqlite"), executor, () -> false);
            activateVariables(story, List.of(
                bool("story:accepted", false), bool("story:returned", false), bool("story:entered", false),
                bool("story:done", false), integer("story:kills", 0, 0, 5)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, quest());
            UUID player = UUID.randomUUID();

            quests.killed(player, "minecraft:zombie", "before-active");
            Thread.sleep(50);
            assertEquals(0, integer(story, player, "story:kills"));

            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "accept")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertEquals("story:zombie_hunt", quests.projection(player).trackedQuest().orElseThrow().key());
            assertEquals("Kill zombies 0/5", quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst().line());

            quests.killed(player, "minecraft:skeleton", "wrong");
            for (int index = 0; index < 5; index++) quests.killed(player, "minecraft:zombie", "kill-" + index);
            await(() -> integer(story, player, "story:kills") == 5);
            awaitFirstObjective(quests, player, QuestRuntime.ObjectiveLine::completed);
            List<QuestRuntime.ObjectiveLine> lines = quests.projection(player).trackedQuest().orElseThrow().objectives();
            assertEquals("✓ Kill zombies 5/5", lines.getFirst().line());
            assertTrue(lines.stream().anyMatch(line -> line.key().equals("story:return")));

            quests.interacted(player, "story:wrong_npc", "wrong-npc");
            Thread.sleep(25);
            assertFalse(story.valueFor(player, "story:returned").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            quests.interacted(player, "story:guide", "return");
            quests.enteredLocation(player, QuestDefinition.LocationKind.REGION, "story:crypt", "enter");
            await(() -> story.valueFor(player, "story:returned").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow()
                && story.valueFor(player, "story:entered").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());

            assertEquals(QuestRuntime.Status.ACTIVE, quests.projection(player).trackedQuest().orElseThrow().status());
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(quests.projection(player).trackedQuest().isEmpty());
            long stableRevision = quests.projection(player).revision();
            quests.projection(player); quests.projection(player);
            assertEquals(stableRevision, quests.projection(player).revision());
        }
    }

    @Test
    void completesOnlyTheMatchingPoiReachObjective() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("poi-objective.sqlite"), executor, () -> false);
            activateVariables(story, List.of(bool("story:accepted", false), bool("story:done", false), bool("story:reached", false)));
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
            activateQuest(quests, locationQuest("poi", "point:fontana", "story:reached"));
            UUID player = UUID.randomUUID();
            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "accept")).toCompletableFuture().get(5, TimeUnit.SECONDS);

            quests.enteredLocation(player, QuestDefinition.LocationKind.REGION, "point:fontana", "wrong-kind");
            Thread.sleep(25);
            assertFalse(story.valueFor(player, "story:reached").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            quests.enteredLocation(player, QuestDefinition.LocationKind.POI, "point:fontana", "poi-entry");
            await(() -> story.valueFor(player, "story:reached").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
        }
    }

    @Test
    void resumesOfflineZombieStoryAtTwoOfFiveAndAfterCompletion() throws Exception {
        Path database = temporaryDirectory.resolve("offline-restart.sqlite");
        UUID player = UUID.randomUUID();
        List<RuntimeResourceView> variables = List.of(
            bool("story:accepted", false), bool("story:returned", false), bool("story:entered", false),
            bool("story:done", false), integer("story:kills", 0, 0, 5));

        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story, variables);
            QuestProjectionRuntime quests = successfulTransitions(story);
            activateQuest(quests, quest());
            story.mutate(new StoryState.Mutation(player, "story:accepted", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "offline-accept"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            quests.killed(player, "minecraft:zombie", "offline-kill-1");
            quests.killed(player, "minecraft:zombie", "offline-kill-2");
            await(() -> integer(story, player, "story:kills") == 2);
            awaitFirstObjective(quests, player, line -> line.current() == 2);
            assertEquals("Kill zombies 2/5",
                quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst().line());
            quests.close();
            story.close();
        }

        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story, variables);
            QuestProjectionRuntime quests = successfulTransitions(story);
            activateQuest(quests, quest());
            quests.killed(player, "minecraft:zombie", "offline-kill-3");
            await(() -> integer(story, player, "story:kills") == 3);
            awaitFirstObjective(quests, player, line -> line.current() == 3);
            assertEquals("Kill zombies 3/5",
                quests.projection(player).trackedQuest().orElseThrow().objectives().getFirst().line());
            for (int index = 4; index <= 5; index++) {
                quests.killed(player, "minecraft:zombie", "offline-kill-" + index);
            }
            await(() -> integer(story, player, "story:kills") == 5);
            quests.interacted(player, "story:guide", "offline-return");
            await(() -> story.valueFor(player, "story:returned").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET, new StoryValues.BooleanValue(true), "offline-complete"))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(quests.projection(player).trackedQuest().isEmpty());
            quests.close();
            story.close();
        }

        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = new StoryStateRuntime(database, executor, () -> false);
            activateVariables(story, variables);
            QuestProjectionRuntime quests = successfulTransitions(story);
            activateQuest(quests, quest());
            assertEquals(5, integer(story, player, "story:kills"));
            assertTrue(story.valueFor(player, "story:done").map(snapshot -> ((StoryValues.BooleanValue) snapshot.value()).value()).orElseThrow());
            assertTrue(quests.projection(player).trackedQuest().isEmpty());
            quests.close();
            story.close();
        }
    }

    private static QuestProjectionRuntime successfulTransitions(StoryStateRuntime story) {
        return new QuestProjectionRuntime(story, Runnable::run, ignored -> {});
    }

    private static void activateVariables(StoryStateRuntime story, List<RuntimeResourceView> variables) throws Exception {
        var prepared = new QuestVariableMaterializer(story).prepare(QuestCompletionTestSupport.context(), variables);
        prepared.apply(); prepared.publish(); prepared.afterPublish();
    }
    private static void activateQuest(QuestProjectionRuntime quests, RuntimeResourceView quest) throws Exception {
        activateQuests(quests, List.of(quest));
    }
    private static void activateQuests(QuestProjectionRuntime quests, List<RuntimeResourceView> questsToActivate) throws Exception {
        var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), questsToActivate);
        prepared.apply(); prepared.publish(); prepared.afterPublish();
    }
    private static ExternalStatuses externalStatuses(StoryStateRuntime story) {
        var active = new AtomicReference<>(true);
        Set<UUID> completed = ConcurrentHashMap.newKeySet();
        ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(),
            (playerId, token) -> "%active%".equals(token) ? active.get().toString() : Boolean.toString(completed.contains(playerId)));
        external.activate(Map.of(
            "external:active", new ExternalValueRuntime.Definition("external:active", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%active%"),
            "external:completed", new ExternalValueRuntime.Definition("external:completed", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%completed%")));
        story.externalValues(external);
        return new ExternalStatuses(active, completed);
    }
    private static RuntimeResourceView bool(String key, boolean initial) {
        JsonObject body = baseVariable(key, "boolean"); body.addProperty("initialValue", initial); return resource(key, "variable", body);
    }
    private static RuntimeResourceView serverBool(String key, boolean initial) {
        JsonObject body = baseVariable(key, "boolean"); body.addProperty("scope", "server");
        body.addProperty("initialValue", initial); return resource(key, "variable", body);
    }
    private static RuntimeResourceView integer(String key, long initial, long min, long max) {
        JsonObject body = baseVariable(key, "integer"); body.addProperty("initialValue", initial);
        JsonObject constraints = new JsonObject(); constraints.addProperty("min", min); constraints.addProperty("max", max); body.add("constraints", constraints);
        return resource(key, "variable", body);
    }
    private static JsonObject baseVariable(String key, String type) {
        JsonObject body = new JsonObject(); body.addProperty("type", type); body.addProperty("scope", "player");
        body.addProperty("variableKey", key); body.addProperty("storyNamespace", "4e8c847b-c0f5-43e8-8662-09ce9aca80ab"); return body;
    }
    private static RuntimeResourceView quest() {
        JsonObject body = new JsonObject(); body.addProperty("questKey", "story:zombie_hunt"); body.addProperty("publicAlias", "zombie_hunt");
        body.addProperty("title", "Zombie Hunt");
        body.add("activation", comparison("story:accepted", "eq", true)); body.add("completion", comparison("story:done", "eq", true));
        JsonArray objectives = new JsonArray();
        objectives.add(objective("story:kills_obj", "kill-entity", "Kill zombies {value}/{target}", item -> {
            item.addProperty("entityType", "minecraft:zombie"); item.addProperty("target", 5); item.addProperty("progressVariableKey", "story:kills");
        }));
        objectives.add(objective("story:return", "interact-npc", "Return to guide", item -> {
            item.addProperty("npcKey", "story:guide"); item.addProperty("completionVariableKey", "story:returned"); item.add("visibleWhen", comparison("story:kills", "gte", 5));
        }));
        objectives.add(objective("story:crypt_obj", "reach-location", "Enter crypt", item -> {
            JsonObject target = new JsonObject(); target.addProperty("kind", "region"); target.addProperty("key", "story:crypt");
            item.add("target", target); item.addProperty("completionVariableKey", "story:entered");
        }));
        body.add("objectives", objectives);
        return resource("story:zombie_hunt", "quest", body);
    }
    private static RuntimeResourceView locationQuest(String kind, String targetKey, String completionKey) {
        JsonObject body = new JsonObject(); body.addProperty("questKey", "story:location"); body.addProperty("publicAlias", "location");
        body.addProperty("title", "Location"); body.add("activation", comparison("story:accepted", "eq", true));
        body.add("completion", comparison("story:done", "eq", true));
        JsonArray objectives = new JsonArray();
        objectives.add(objective("story:location_obj", "reach-location", "Reach location", item -> {
            JsonObject target = new JsonObject(); target.addProperty("kind", kind); target.addProperty("key", targetKey);
            item.add("target", target); item.addProperty("completionVariableKey", completionKey);
        }));
        body.add("objectives", objectives);
        return resource("story:location", "quest", body);
    }
    private static RuntimeResourceView killQuest(String key, String alias, long target) {
        return killQuest(key, alias, target, "minecraft:zombie");
    }
    private static RuntimeResourceView conditionOnlyQuest(String key, String alias, JsonObject activation) {
        return conditionOnlyQuest(key, alias, alias, activation);
    }
    private static RuntimeResourceView conditionOnlyQuest(String key, String alias, String title, JsonObject activation) {
        JsonObject body = new JsonObject(); body.addProperty("questKey", key); body.addProperty("publicAlias", alias); body.addProperty("title", title);
        body.add("activation", activation); body.add("completion", comparison("story:done", "eq", true)); body.add("objectives", new JsonArray());
        return resource(key, "quest", body);
    }
    private static RuntimeResourceView externalStatusQuest(String key, String alias) {
        JsonObject body = new JsonObject(); body.addProperty("questKey", key); body.addProperty("publicAlias", alias); body.addProperty("title", alias);
        body.add("activation", externalComparison("external:active", true));
        body.add("completion", externalComparison("external:completed", true));
        body.add("objectives", new JsonArray());
        return resource(key, "quest", body);
    }
    private static RuntimeResourceView killQuest(String key, String alias, long target, String entityType) {
        return killQuest(key, alias, target, entityType, "story:accepted");
    }
    private static RuntimeResourceView killQuest(String key, String alias, long target, String entityType, String activationKey) {
        JsonObject body = new JsonObject(); body.addProperty("questKey", key); body.addProperty("publicAlias", alias); body.addProperty("title", alias);
        body.add("activation", comparison(activationKey, "eq", true)); body.add("completion", comparison("story:done", "eq", true));
        JsonArray objectives = new JsonArray(); objectives.add(objective(key + "_kills", "kill-entity", "Kill zombies {value}/{target}", item -> {
            item.addProperty("publicAlias", "kills"); item.addProperty("entityType", entityType); item.addProperty("target", target); item.addProperty("progressVariableKey", "story:kills");
        })); body.add("objectives", objectives); return resource(key, "quest", body);
    }
    private static JsonObject objective(String key, String type, String display, java.util.function.Consumer<JsonObject> extra) {
        JsonObject item = new JsonObject(); item.addProperty("key", key); item.addProperty("publicAlias", key.substring(key.indexOf(':') + 1)); item.addProperty("type", type); item.addProperty("name", key); item.addProperty("display", display); extra.accept(item); return item;
    }
    private static JsonObject comparison(String variable, String op, Object literal) {
        JsonObject condition = new JsonObject(); condition.addProperty("op", op);
        JsonObject left = new JsonObject(); left.addProperty("kind", "variable"); left.addProperty("variableKey", variable); condition.add("left", left);
        JsonObject right = new JsonObject(); right.addProperty("kind", "literal");
        if (literal instanceof Boolean value) right.addProperty("value", value); else right.addProperty("value", (Number) literal);
        condition.add("right", right); return condition;
    }
    private static JsonObject externalComparison(String external, boolean literal) {
        JsonObject condition = new JsonObject(); condition.addProperty("op", "eq");
        JsonObject left = new JsonObject(); left.addProperty("kind", "external"); left.addProperty("externalKey", external); condition.add("left", left);
        JsonObject right = new JsonObject(); right.addProperty("kind", "literal"); right.addProperty("value", literal); condition.add("right", right);
        return condition;
    }
    private static JsonObject variableOperand(String key) {
        JsonObject operand = new JsonObject(); operand.addProperty("kind", "variable"); operand.addProperty("variableKey", key); return operand;
    }
    private static JsonObject externalOperand(String key) {
        JsonObject operand = new JsonObject(); operand.addProperty("kind", "external"); operand.addProperty("externalKey", key); return operand;
    }
    private static JsonObject literalOperand(long value) {
        JsonObject operand = new JsonObject(); operand.addProperty("kind", "literal"); operand.addProperty("value", value); return operand;
    }
    private static JsonObject nonIntegerLiteralOperand() {
        JsonObject operand = new JsonObject(); operand.addProperty("kind", "literal"); operand.addProperty("value", "ten"); return operand;
    }
    private static JsonObject fractionalLiteralOperand() {
        JsonObject operand = new JsonObject(); operand.addProperty("kind", "literal"); operand.addProperty("value", 2.5); return operand;
    }
    private static JsonObject progressField(JsonObject current, JsonObject target) {
        JsonObject progress = new JsonObject(); progress.add("current", current); progress.add("target", target); return progress;
    }
    private static RuntimeResourceView conditionProgressQuest(String key, String alias, String display,
                                                               JsonObject completedWhen, JsonObject progressField) {
        JsonObject body = new JsonObject();
        body.addProperty("questKey", key); body.addProperty("publicAlias", alias); body.addProperty("title", alias);
        body.add("activation", comparison("story:accepted", "eq", true));
        body.add("completion", comparison("story:done", "eq", true));
        JsonArray objectives = new JsonArray();
        objectives.add(objective(key + "_obj", "condition", display, item -> {
            item.add("completedWhen", completedWhen);
            if (progressField != null) item.add("progress", progressField);
        }));
        body.add("objectives", objectives);
        return resource(key, "quest", body);
    }
    private static RuntimeResourceView resource(String key, String kind, JsonObject body) {
        if ("quest".equals(kind) && !body.has("completionPlan")) {
            body.add("completionPlan", completionPlan(body.get("questKey").getAsString()));
        }
        return new RuntimeResourceView("direct:component/" + key, kind, "quest".equals(kind) ? 4 : 1, body, List.of(), List.of());
    }
    private static JsonObject completionPlan(String questKey) {
        JsonObject plan = new JsonObject();
        plan.addProperty("schemaVersion", 1);
        plan.addProperty("planId", "plan:" + questKey);
        plan.addProperty("questKey", questKey);
        plan.addProperty("planVersion", 1);
        plan.addProperty("deploymentId", "flow-book");
        plan.addProperty("contentHash", "a".repeat(64));
        plan.add("graph", new JsonObject());
        plan.add("actions", new JsonArray());
        JsonArray capabilities = new JsonArray();
        capabilities.add("flow:quest-completion");
        plan.add("requiredCapabilities", capabilities);
        return QuestCompletionTestSupport.withProgram(plan);
    }
    private static long integer(StoryState story, UUID player, String key) { return ((StoryValues.IntegerValue) story.valueFor(player, key).orElseThrow().value()).value(); }
    /**
     * A committed Story value is visible before the writer thread's subscription has rebuilt the
     * projection, so tests that assert a rendered line wait for the projection itself.
     */
    private static void awaitFirstObjective(QuestProjectionRuntime quests, UUID player,
                                            java.util.function.Predicate<QuestRuntime.ObjectiveLine> ready) throws InterruptedException {
        await(() -> quests.cachedProjection(player).flatMap(QuestRuntime.PlayerProjection::trackedQuest)
            .map(quest -> !quest.objectives().isEmpty() && ready.test(quest.objectives().getFirst())).orElse(false));
    }
    private static void await(BooleanSupplier condition) throws InterruptedException { long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5); while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(10); assertTrue(condition.getAsBoolean()); }
    private static final class TestExecutor implements AsyncExecutor, AutoCloseable { private final ExecutorService executor = Executors.newCachedThreadPool(); @Override public void execute(Runnable task) { executor.execute(task); } @Override public void close() throws InterruptedException { executor.shutdownNow(); executor.awaitTermination(5, TimeUnit.SECONDS); } }
    private record ExternalStatuses(AtomicReference<Boolean> active, Set<UUID> completed) {}
}
