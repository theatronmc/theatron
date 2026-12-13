package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryText;
import com.apeyron.theatron.api.story.StoryValues;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

import static org.junit.jupiter.api.Assertions.*;

/** ADR-0137: Quest title, Objective lines and completion text print each viewer's Story values. */
final class QuestStoryTextTest {
    private static final UUID ADA = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID BOB = UUID.fromString("00000000-0000-0000-0000-00000000000b");
    @TempDir Path temporaryDirectory;

    @Test
    void eachViewerSeesTheirOwnPlayerValueAndTheSameServerValueLive() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            activate(quests, quest());
            quests.playerAvailable(ADA); quests.playerAvailable(BOB);
            set(story, ADA, "story:coins", 7); set(story, BOB, "story:coins", 3); set(story, null, "story:pot", 120);

            await(() -> title(quests, ADA).equals("Monete 7") && title(quests, BOB).equals("Monete 3"));
            await(() -> line(quests, ADA).equals("0/5 · piatto 120") && line(quests, BOB).equals("0/5 · piatto 120"));
            // The PAPI objective line reads the same rendering.
            assertEquals(java.util.Optional.of("0/5 · piatto 120"), quests.objectiveLine(ADA, "hunt", "kills"));

            set(story, null, "story:pot", 125);
            await(() -> line(quests, ADA).equals("0/5 · piatto 125") && line(quests, BOB).equals("0/5 · piatto 125"));
            set(story, ADA, "story:coins", 8);
            await(() -> title(quests, ADA).equals("Monete 8"));
            assertEquals("Monete 3", title(quests, BOB));
            quests.close(); story.close();
        }
    }

    @Test
    void aBurstOfServerChangesRebuildsEachViewerOnceAndUnchangedTextPublishesNothingNew() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(executor);
            ConcurrentLinkedQueue<Runnable> tick = new ConcurrentLinkedQueue<>();
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, tick::add, error -> { throw new AssertionError(error); });
            activate(quests, quest());
            quests.playerAvailable(ADA); quests.playerAvailable(BOB);
            quests.projection(ADA); quests.projection(BOB);
            settle(tick);
            Map<UUID, AtomicInteger> rebuilds = new ConcurrentHashMap<>();
            quests.subscribe(update -> rebuilds.computeIfAbsent(update.playerId(), ignored -> new AtomicInteger()).incrementAndGet());
            long before = quests.cachedProjection(ADA).orElseThrow().revision();

            for (int change = 1; change <= 50; change++) set(story, null, "story:pot", change);
            await(() -> !tick.isEmpty());
            Thread.sleep(50); // Every committed change has reached the subscription by now.
            assertEquals(1, tick.size(), "fifty server-scope commits schedule one flush");
            drain(tick);
            assertEquals(1, rebuilds.get(ADA).get()); assertEquals(1, rebuilds.get(BOB).get());
            assertEquals("0/5 · piatto 50", line(quests, ADA));
            long after = quests.cachedProjection(ADA).orElseThrow().revision();
            assertTrue(after > before);

            // Same value again: the viewer is rebuilt but the projection, and so every packet, stays as it was.
            set(story, null, "story:pot", 50);
            Thread.sleep(50);
            drain(tick);
            assertEquals(after, quests.cachedProjection(ADA).orElseThrow().revision());
            quests.close(); story.close();
        }
    }

    @Test
    void aServerFlushRespectsItsPerTickBudget() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(executor);
            ConcurrentLinkedQueue<Runnable> tick = new ConcurrentLinkedQueue<>();
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, tick::add, error -> { throw new AssertionError(error); });
            activate(quests, quest());
            int viewers = QuestProjectionRuntime.SERVER_FLUSH_BUDGET + 6;
            for (int index = 0; index < viewers; index++) quests.playerAvailable(new UUID(1, index));
            settle(tick);
            Map<UUID, AtomicInteger> rebuilds = new ConcurrentHashMap<>();
            quests.subscribe(update -> rebuilds.computeIfAbsent(update.playerId(), ignored -> new AtomicInteger()).incrementAndGet());
            set(story, null, "story:pot", 9);
            await(() -> !tick.isEmpty());
            Thread.sleep(50);
            assertEquals(1, tick.size());
            tick.poll().run();
            assertEquals(QuestProjectionRuntime.SERVER_FLUSH_BUDGET, rebuilds.size());
            assertEquals(1, tick.size(), "the rest carries to the next tick");
            tick.poll().run();
            assertEquals(viewers, rebuilds.size());
            quests.close(); story.close();
        }
    }

    @Test
    void externalValuesRenderTheirResolvedTextAndALineWithoutACountKeepsItsStoryValues() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(executor);
            ExternalValueRuntime external = new ExternalValueRuntime(() -> true, java.util.logging.Logger.getAnonymousLogger(), (player, token) -> "42");
            external.activate(Map.of("story:online", new ExternalValueRuntime.Definition("story:online", StoryValues.ValueType.INTEGER, StoryValues.Scope.SERVER, "%online%")));
            story.externalValues(external);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            JsonObject body = quest().body();
            body.add("titleTemplate", template("[{\"kind\":\"literal\",\"text\":\"Online \"},{\"kind\":\"external\",\"key\":\"story:online\"}]"));
            JsonObject line = new JsonObject(); line.addProperty("key", "story:gather"); line.addProperty("publicAlias", "gather"); line.addProperty("type", "condition");
            line.addProperty("name", "Raccogli"); line.addProperty("display", "Raccogli ({value}/{target}) per {variable:story:pot}");
            line.add("completedWhen", comparison("story:done", true));
            line.add("displayTemplate", template("[{\"kind\":\"literal\",\"text\":\"Raccogli (\"},{\"kind\":\"context\",\"name\":\"value\"},{\"kind\":\"literal\",\"text\":\"/\"},{\"kind\":\"context\",\"name\":\"target\"},{\"kind\":\"literal\",\"text\":\") per \"},{\"kind\":\"variable\",\"key\":\"story:pot\"}]"));
            body.getAsJsonArray("objectives").add(line);
            activate(quests, resource(body));
            quests.playerAvailable(ADA);
            set(story, null, "story:pot", 30);
            var projection = quests.projection(ADA).trackedQuest().orElseThrow();
            assertEquals("Online 42", projection.title());
            assertEquals("Raccogli per 30", projection.objectives().get(1).line());
            quests.close(); story.close();
        }
    }

    @Test
    void theCountIsCutAroundStorySegmentsExactlyAsForAuthoredText() {
        StoryText counted = StoryText.fromJson(JsonParser.parseString(
            "[{\"kind\":\"variable\",\"key\":\"story:pot\"},{\"kind\":\"literal\",\"text\":\" · \"},{\"kind\":\"context\",\"name\":\"value\"},{\"kind\":\"literal\",\"text\":\"/\"},{\"kind\":\"context\",\"name\":\"target\"}]"),
            java.util.Set.of("value", "target"));
        assertEquals(List.of(new StoryText.VariableRef("story:pot")), QuestProjectionRuntime.withoutCount(counted, "Nome").segments());
        StoryText onlyCount = StoryText.fromJson(JsonParser.parseString(
            "[{\"kind\":\"context\",\"name\":\"value\"},{\"kind\":\"literal\",\"text\":\"/\"},{\"kind\":\"context\",\"name\":\"target\"}]"), java.util.Set.of("value", "target"));
        assertEquals(List.of(new StoryText.Literal("Nome")), QuestProjectionRuntime.withoutCount(onlyCount, "Nome").segments());
    }

    @Test
    void aMalformedTemplateIsRefusedAtActivation() throws Exception {
        try (TestExecutor executor = new TestExecutor()) {
            StoryStateRuntime story = story(executor);
            QuestProjectionRuntime quests = new QuestProjectionRuntime(story);
            JsonObject body = quest().body();
            body.add("titleTemplate", template("[{\"kind\":\"context\",\"name\":\"value\"}]"));
            assertThrows(com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException.class,
                () -> new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(resource(body))));
            quests.close(); story.close();
        }
    }

    private StoryStateRuntime story(TestExecutor executor) throws Exception {
        StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve(UUID.randomUUID() + ".sqlite"), executor, () -> false);
        var prepared = new QuestVariableMaterializer(story).prepare(QuestCompletionTestSupport.context(), List.of(
            bool("story:accepted", true), bool("story:done", false), integer("story:kills", "player"),
            integer("story:coins", "player"), integer("story:pot", "server")));
        prepared.apply(); prepared.publish(); prepared.afterPublish();
        return story;
    }

    /** A Kill Quest whose title prints a player value and whose line prints a server value. */
    private static RuntimeResourceView quest() {
        JsonObject body = new JsonObject(); body.addProperty("questKey", "story:hunt"); body.addProperty("publicAlias", "hunt");
        body.addProperty("title", "Monete {variable:story:coins}");
        body.add("titleTemplate", template("[{\"kind\":\"literal\",\"text\":\"Monete \"},{\"kind\":\"variable\",\"key\":\"story:coins\"}]"));
        body.add("activation", comparison("story:accepted", true)); body.add("completion", comparison("story:done", true));
        JsonObject kill = new JsonObject(); kill.addProperty("key", "story:kills_obj"); kill.addProperty("publicAlias", "kills"); kill.addProperty("type", "kill-entity");
        kill.addProperty("name", "Zombi"); kill.addProperty("display", "{value}/{target} · piatto {variable:story:pot}");
        kill.add("displayTemplate", template("[{\"kind\":\"context\",\"name\":\"value\"},{\"kind\":\"literal\",\"text\":\"/\"},{\"kind\":\"context\",\"name\":\"target\"},{\"kind\":\"literal\",\"text\":\" · piatto \"},{\"kind\":\"variable\",\"key\":\"story:pot\"}]"));
        kill.addProperty("entityType", "minecraft:zombie"); kill.addProperty("target", 5); kill.addProperty("progressVariableKey", "story:kills");
        JsonArray objectives = new JsonArray(); objectives.add(kill); body.add("objectives", objectives);
        return resource(body);
    }
    private static JsonObject template(String segments) {
        JsonObject template = new JsonObject(); template.add("segments", JsonParser.parseString(segments)); return template;
    }
    private static void activate(QuestProjectionRuntime quests, RuntimeResourceView quest) throws Exception {
        var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(quest));
        prepared.apply(); prepared.publish(); prepared.afterPublish();
    }
    private static void set(StoryState story, UUID player, String key, long value) {
        story.mutate(new StoryState.Mutation(player, key, StoryState.MutationOperation.SET, new StoryValues.IntegerValue(value), UUID.randomUUID().toString()))
            .toCompletableFuture().join();
    }
    private static String title(QuestProjectionRuntime quests, UUID player) {
        return quests.cachedProjection(player).flatMap(QuestRuntime.PlayerProjection::trackedQuest).map(QuestRuntime.TrackedQuest::title).orElse("");
    }
    private static String line(QuestProjectionRuntime quests, UUID player) {
        return quests.cachedProjection(player).flatMap(QuestRuntime.PlayerProjection::trackedQuest)
            .map(quest -> quest.objectives().isEmpty() ? "" : quest.objectives().getFirst().line()).orElse("");
    }
    private static void drain(ConcurrentLinkedQueue<Runnable> tick) { Runnable task; while ((task = tick.poll()) != null) task.run(); }
    /** Runs the joins' asynchronous reward resumption until nothing else arrives. */
    private static void settle(ConcurrentLinkedQueue<Runnable> tick) throws InterruptedException {
        do { drain(tick); Thread.sleep(150); } while (!tick.isEmpty());
    }
    private static RuntimeResourceView bool(String key, boolean initial) {
        JsonObject body = variable(key, "boolean", "player"); body.addProperty("initialValue", initial); return new RuntimeResourceView("direct:component/" + key, "variable", 1, body, List.of(), List.of());
    }
    private static RuntimeResourceView integer(String key, String scope) {
        JsonObject body = variable(key, "integer", scope); body.addProperty("initialValue", 0);
        JsonObject constraints = new JsonObject(); constraints.addProperty("min", 0); constraints.addProperty("max", 1000); body.add("constraints", constraints);
        return new RuntimeResourceView("direct:component/" + key, "variable", 1, body, List.of(), List.of());
    }
    private static JsonObject variable(String key, String type, String scope) {
        JsonObject body = new JsonObject(); body.addProperty("type", type); body.addProperty("scope", scope);
        body.addProperty("variableKey", key); body.addProperty("storyNamespace", "4e8c847b-c0f5-43e8-8662-09ce9aca80ab"); return body;
    }
    private static JsonObject comparison(String variable, boolean literal) {
        JsonObject condition = new JsonObject(); condition.addProperty("op", "eq");
        JsonObject left = new JsonObject(); left.addProperty("kind", "variable"); left.addProperty("variableKey", variable); condition.add("left", left);
        JsonObject right = new JsonObject(); right.addProperty("kind", "literal"); right.addProperty("value", literal); condition.add("right", right);
        return condition;
    }
    private static RuntimeResourceView resource(JsonObject body) {
        JsonObject plan = new JsonObject();
        plan.addProperty("schemaVersion", 1); plan.addProperty("planId", "plan:story:hunt"); plan.addProperty("questKey", "story:hunt");
        plan.addProperty("planVersion", 1); plan.addProperty("deploymentId", "flow-book"); plan.addProperty("contentHash", "a".repeat(64));
        plan.add("graph", new JsonObject()); plan.add("actions", new JsonArray());
        JsonArray capabilities = new JsonArray(); capabilities.add("flow:quest-completion"); plan.add("requiredCapabilities", capabilities);
        body.add("completionPlan", QuestCompletionTestSupport.withProgram(plan));
        return new RuntimeResourceView("direct:component/story:hunt", "quest", 4, body, List.of(), List.of());
    }
    private static void await(BooleanSupplier condition) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(10);
        assertTrue(condition.getAsBoolean());
    }
    private static final class TestExecutor implements AsyncExecutor, AutoCloseable {
        private final ExecutorService executor = Executors.newCachedThreadPool();
        @Override public void execute(Runnable task) { executor.execute(task); }
        @Override public void close() throws InterruptedException { executor.shutdownNow(); executor.awaitTermination(5, TimeUnit.SECONDS); }
    }
}
