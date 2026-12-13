package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.api.story.StoryExternalContract;
import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.story.StoryWriteContract;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Test bridge for Content's graph tests: Quest's own Story store, the Story contracts the Quest module provides and its Quest
 * projection, with one published Quest whose single objective counts an integer progress variable that Flow graphs write
 * ({@code tracking: external}). The runtimes are package-private, hence this class in Quest's package.
 */
public final class QuestObjectiveFixture implements AutoCloseable {
    private static final String HASH = "a".repeat(64);
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Map<String, RuntimeResourceView> programs = new ConcurrentHashMap<>();
    private final String questKey;
    private final String progressVariable;
    private final StoryStateRuntime story;
    private final StoryExtensionRuntime reads;
    private final QuestProjectionRuntime quests;
    private final StoryWriteRuntime writes;

    public QuestObjectiveFixture(Path database, String questKey, String progressVariable, long target) throws Exception {
        this.questKey = questKey;
        this.progressVariable = progressVariable;
        AsyncExecutor async = executor::execute;
        story = new StoryStateRuntime(database, async, () -> false);
        reads = new StoryExtensionRuntime(story, Bukkit::isPrimaryThread);
        quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
        // Quest's own gate: a locked objective's progress cannot be written.
        writes = new StoryWriteRuntime(story, Bukkit::isPrimaryThread, (who, key) -> !quests.blockedProgressVariables(who).contains(key));
        var variables = new QuestVariableMaterializer(story).prepare(context(), List.of(
            bool("story:accepted", true), bool("story:done", false), integer(progressVariable, target)));
        variables.apply(); variables.publish(); variables.afterPublish();
        var published = new QuestMaterializer(quests).prepare(context(), List.of(quest(target)));
        published.apply(); published.publish(); published.afterPublish();
    }

    public StoryExtensionContract reads() { return reads; }

    public StoryExternalContract external() { return reads; }

    public StoryWriteContract writes() { return writes; }

    public void playerAvailable(UUID playerId) { quests.playerAvailable(playerId); }

    /** The committed progress variable. */
    public long progressVariable(UUID playerId) {
        return story.valueFor(playerId, progressVariable).map(value -> ((StoryValues.IntegerValue) value.value()).value()).orElse(-1L);
    }

    /** The Quest's objective as the player's projection shows it. */
    public Optional<QuestRuntime.ObjectiveLine> objective(UUID playerId) {
        return quests.projection(playerId).trackedQuest().filter(quest -> quest.key().equals(questKey))
            .flatMap(quest -> quest.objectives().stream().findFirst());
    }

    public QuestRuntime.Status status(UUID playerId) {
        return quests.projection(playerId).trackedQuest().map(QuestRuntime.TrackedQuest::status).orElse(QuestRuntime.Status.INACTIVE);
    }

    private RuntimeResourceView quest(long target) {
        JsonObject body = new JsonObject();
        body.addProperty("questKey", questKey);
        body.addProperty("publicAlias", "furnished");
        body.addProperty("title", "Furnished");
        body.add("activation", comparison("story:accepted", true));
        body.add("completion", comparison("story:done", true));
        JsonObject objective = new JsonObject();
        objective.addProperty("key", questKey + "_uses");
        objective.addProperty("publicAlias", "uses");
        objective.addProperty("type", "kill-entity");
        objective.addProperty("name", "Use the chair");
        objective.addProperty("display", "Use the chair {value}/{target}");
        objective.addProperty("entityType", "minecraft:zombie");
        objective.addProperty("target", target);
        objective.addProperty("progressVariableKey", progressVariable);
        // Progress comes from Flow graphs writing the variable, not from Quest's own kill counting.
        objective.addProperty("tracking", "external");
        JsonArray objectives = new JsonArray();
        objectives.add(objective);
        body.add("objectives", objectives);
        body.add("completionPlan", completionPlan());
        return new RuntimeResourceView("direct:component/" + questKey, "quest", 4, body, List.of(), List.of());
    }

    /** The smallest committed completion plan: its server-side program, with no action. */
    private JsonObject completionPlan() {
        JsonObject plan = new JsonObject();
        plan.addProperty("schemaVersion", 1);
        plan.addProperty("planId", "plan:" + questKey);
        plan.addProperty("questKey", questKey);
        plan.addProperty("planVersion", 1);
        plan.addProperty("deploymentId", "flow-book");
        plan.add("actions", new JsonArray());
        JsonArray capabilities = new JsonArray();
        capabilities.add("flow:quest-completion");
        plan.add("requiredCapabilities", capabilities);
        String key = "module:quest/" + UUID.nameUUIDFromBytes(("plan:" + questKey + "[]").getBytes(StandardCharsets.UTF_8));
        JsonObject graph = new JsonObject();
        JsonObject call = new JsonObject();
        call.addProperty("key", key);
        call.addProperty("root", "called");
        graph.add("program", call);
        graph.addProperty("requiresOnline", false);
        graph.add("actionNodes", new JsonArray());
        plan.add("graph", graph);
        JsonObject root = new JsonObject();
        root.addProperty("id", "called");
        root.addProperty("entryId", "theatron:quest.completion-server-called");
        JsonArray nodes = new JsonArray();
        nodes.add(root);
        JsonObject compiled = new JsonObject();
        compiled.add("nodes", nodes);
        JsonObject published = new JsonObject();
        published.add("compiled", compiled);
        published.addProperty("graphSha256", HASH);
        published.addProperty("lockSha256", HASH);
        programs.put("theatron:flow.graph/" + key, new RuntimeResourceView(key, "theatron:flow.graph", 1, published, List.of(), List.of()));
        plan.addProperty("contentHash", QuestCompletionDispatcher.CompletionPlan.contentHashFor("plan:" + questKey, questKey, 1, "flow-book",
            CanonicalJson.serialize(graph), List.of(), List.of("flow:quest-completion")));
        return plan;
    }

    private RuntimeMaterializationContext context() {
        return RuntimeMaterializationContext.local().withResources((kind, key) -> {
            if (kind.equals("theatron:extensions.lock") && key.equals("server:extension-lock")) {
                JsonObject lock = new JsonObject();
                lock.addProperty("lockSha256", HASH);
                lock.add("resources", new JsonArray());
                return Optional.of(new RuntimeResourceView(key, kind, 1, lock, List.of(), List.of()));
            }
            return Optional.ofNullable(programs.get(kind + "/" + key));
        });
    }

    private static RuntimeResourceView bool(String key, boolean initial) {
        JsonObject body = variable(key, "boolean");
        body.addProperty("initialValue", initial);
        return new RuntimeResourceView("direct:component/" + key, "variable", 1, body, List.of(), List.of());
    }

    private static RuntimeResourceView integer(String key, long maximum) {
        JsonObject body = variable(key, "integer");
        body.addProperty("initialValue", 0);
        JsonObject constraints = new JsonObject();
        constraints.addProperty("min", 0);
        constraints.addProperty("max", maximum);
        body.add("constraints", constraints);
        return new RuntimeResourceView("direct:component/" + key, "variable", 1, body, List.of(), List.of());
    }

    private static JsonObject variable(String key, String type) {
        JsonObject body = new JsonObject();
        body.addProperty("type", type);
        body.addProperty("scope", "player");
        body.addProperty("variableKey", key);
        body.addProperty("storyNamespace", "4e8c847b-c0f5-43e8-8662-09ce9aca80ab");
        return body;
    }

    private static JsonObject comparison(String variable, boolean literal) {
        JsonObject condition = new JsonObject();
        condition.addProperty("op", "eq");
        JsonObject left = new JsonObject();
        left.addProperty("kind", "variable");
        left.addProperty("variableKey", variable);
        condition.add("left", left);
        JsonObject right = new JsonObject();
        right.addProperty("kind", "literal");
        right.addProperty("value", literal);
        condition.add("right", right);
        return condition;
    }

    @Override public void close() throws Exception {
        writes.close();
        reads.close();
        quests.close();
        story.close();
        executor.shutdownNow();
        executor.awaitTermination(5, TimeUnit.SECONDS);
    }
}
