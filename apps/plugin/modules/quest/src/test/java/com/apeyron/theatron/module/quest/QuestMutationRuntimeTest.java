package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.quest.QuestMutationContract;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assertions.*;

class QuestMutationRuntimeTest {
    @TempDir Path directory;
    private static final String NAMESPACE = "8a0301f8-a33f-4428-90db-d027757331de";
    private static final String HASH = "a".repeat(64);
    private final MainThread main = new MainThread() {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long ticks, Runnable task) { throw new AssertionError(); }
        @Override public Registration repeating(long delay, long period, Runnable task) { throw new AssertionError(); }
    };
    @Test void rollingReceiptRetentionNeverDeletesQuestWritesOrOtherNamespaces() throws Exception {
        Path path = directory.resolve("retention.sqlite");
        var story = new StoryStateRuntime(path, Runnable::run, () -> false);
        activate(story); story.close();
        try (var connection = java.sql.DriverManager.getConnection("jdbc:sqlite:" + path);
             var sql = connection.createStatement()) {
            sql.executeUpdate("""
                INSERT INTO story_mutations(story_namespace,causation_id,signature,variable_key,subject,value_type,changed,revision)
                VALUES ('target','quest-completion:old','s','v','p','integer',1,1),
                       ('other','ordinary:old','s','v','p','integer',1,1)
                """);
            sql.executeUpdate("""
                WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100002)
                INSERT INTO story_mutations(story_namespace,causation_id,signature,variable_key,subject,value_type,changed,revision)
                SELECT 'target','ordinary:'||x,'s','v','p','integer',1,x FROM n
                """);
            StoryStateDatabase.pruneReceipts(connection, "target");
            try (var rows = sql.executeQuery("SELECT count(*) FROM story_mutations WHERE story_namespace='target'")) {
                assertTrue(rows.next()); assertEquals(100001, rows.getInt(1));
            }
            try (var rows = sql.executeQuery("SELECT causation_id FROM story_mutations WHERE causation_id IN ('quest-completion:old','ordinary:old','ordinary:1','ordinary:2') ORDER BY causation_id")) {
                assertTrue(rows.next()); assertEquals("ordinary:old", rows.getString(1));
                assertTrue(rows.next()); assertEquals("quest-completion:old", rows.getString(1)); assertFalse(rows.next());
            }
        }
    }
    @Test void committedAdditionRecoversWithoutRepeatingAfterSourceChangesAndProgressLocks() throws Exception {
        var worker = Executors.newSingleThreadExecutor();
        Path path = directory.resolve("quest-mutations.sqlite");
        UUID player = UUID.randomUUID();
        try {
            var story = new StoryStateRuntime(path, worker::execute, () -> false);
            activate(story);
            var quests = new QuestProjectionRuntime(story, Runnable::run, error -> { throw new AssertionError(error); });
            var prepared = new QuestMaterializer(quests).prepare(QuestCompletionTestSupport.context(), List.of(quest()));
            prepared.apply(); prepared.publish(); prepared.afterPublish();
            story.mutate(new StoryState.Mutation(player, "story:done", StoryState.MutationOperation.SET,
                new StoryValues.BooleanValue(true), "fixture:complete")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            var completion = story.completion(player, "quest:first").orElseThrow();
            var journal = story.completionJournal(completion, HASH, Set.of("write"));
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, journal.begin("b".repeat(64), "write").toCompletableFuture().get());
            var writes = new QuestMutationRuntime(story, main, () -> true, (id, key) -> true);
            var request = new QuestMutationContract.Request(player, new RuntimeResourceReference("theatron:quest", "quest:first"),
                completion.occurrence().occurrenceId(), "increment", new RuntimeResourceReference("theatron:variable", "story:counter"),
                new RuntimeResourceReference("theatron:variable", "story:source"));
            assertThrows(java.util.concurrent.ExecutionException.class,
                () -> writes.submit(request).getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertNull(story.completionContext(completion, HASH, null).toCompletableFuture().get());
            story.completionContext(completion, HASH, Map.of("theatron:quest.completion", new EntryValue.StringValue(completion.occurrence().occurrenceId())))
                .toCompletableFuture().get(5, TimeUnit.SECONDS);
            assertTrue(writes.submit(request).getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS));
            assertEquals(new StoryValues.IntegerValue(2), story.valueFor(player, "story:counter").orElseThrow().value());
            story.mutate(new StoryState.Mutation(player, "story:source", StoryState.MutationOperation.SET,
                new StoryValues.IntegerValue(9), "fixture:source-changed")).toCompletableFuture().get(5, TimeUnit.SECONDS);
            // Simulate loss of the host acknowledgement after the Story transaction committed.
            writes.close(); quests.close(); story.close();
            var restored = new StoryStateRuntime(path, worker::execute, () -> false);
            activate(restored);
            var retry = restored.completionJournal(completion, HASH, Set.of("write"));
            assertEquals(InvocationJournal.Admission.Execute.INSTANCE, retry.begin("b".repeat(64), "write").toCompletableFuture().get());
            var resumed = new QuestMutationRuntime(restored, main, () -> true, (id, key) -> false);
            assertTrue(resumed.submit(request).getCompletion().toCompletableFuture().get(5, TimeUnit.SECONDS), "the original receipt wins over new inputs and a later lock");
            assertEquals(new StoryValues.IntegerValue(2), restored.valueFor(player, "story:counter").orElseThrow().value());
            assertEquals(new StoryValues.IntegerValue(9), restored.valueFor(player, "story:source").orElseThrow().value());
            assertThrows(IllegalArgumentException.class, () -> resumed.submit(new QuestMutationContract.Request(player, request.quest(), request.completionId(),
                "unknown", request.variable(), request.source())));
            assertThrows(IllegalArgumentException.class, () -> resumed.submit(new QuestMutationContract.Request(UUID.randomUUID(), request.quest(), request.completionId(),
                request.actionKey(), request.variable(), request.source())));
            assertThrows(IllegalArgumentException.class, () -> resumed.submit(new QuestMutationContract.Request(player, request.quest(), request.completionId(),
                request.actionKey(), new RuntimeResourceReference("theatron:variable", "story:source"), request.source())));
            resumed.close(); restored.close();
        } finally { worker.shutdownNow(); assertTrue(worker.awaitTermination(5, TimeUnit.SECONDS)); }
    }
    private static void activate(StoryStateRuntime story) throws Exception {
        var prepared = new QuestVariableMaterializer(story).prepare(QuestCompletionTestSupport.context(), List.of(
            variable("story:done", "boolean", false), variable("story:counter", "integer", 0), variable("story:source", "integer", 2)));
        prepared.apply(); prepared.publish(); prepared.afterPublish();
    }
    private static RuntimeResourceView variable(String key, String type, Object initial) {
        JsonObject body = new JsonObject(); body.addProperty("variableKey", key); body.addProperty("storyNamespace", NAMESPACE);
        body.addProperty("type", type); body.addProperty("scope", "player");
        if (initial instanceof Boolean flag) body.addProperty("initialValue", flag); else body.addProperty("initialValue", (Number) initial);
        if (type.equals("integer")) body.add("constraints", JsonParser.parseString("{\"min\":0,\"max\":100}"));
        return new RuntimeResourceView(key, "variable", 1, body, List.of(), List.of());
    }
    private static RuntimeResourceView quest() {
        JsonObject body = JsonParser.parseString("""
            {"questKey":"quest:first","publicAlias":"first","title":"First","objectives":[],
             "activation":{"op":"eq","left":{"kind":"variable","variableKey":"story:done"},"right":{"kind":"literal","value":false}},
             "completion":{"op":"eq","left":{"kind":"variable","variableKey":"story:done"},"right":{"kind":"literal","value":true}},
             "completionPlan":{"schemaVersion":1,"planId":"plan:first","questKey":"quest:first","planVersion":1,"deploymentId":"flow-book",
               "graph":{"program":{"key":"module:quest/first","root":"called"},"requiresOnline":false,"actionNodes":["write"],
                 "publishedGraph":{"compiled":{"nodes":[{"id":"called","entryId":"theatron:quest.completion-server-called"},{"id":"write","entryId":"theatron:quest.write"}]}},
                 "publicationLock":{"resources":[]}},
               "actions":[{"key":"increment","nodeType":"action.variable-set","recoveryClass":"durable-idempotent",
                 "config":{"variableKey":"story:counter","operation":"add","value":{"kind":"story-variable","variableKey":"story:source"}}}],
               "requiredCapabilities":["flow:quest-completion"]}}
            """).getAsJsonObject();
        body.addProperty("storyNamespace", NAMESPACE);
        var graph = body.getAsJsonObject("completionPlan").getAsJsonObject("graph");
        graph.getAsJsonObject("publishedGraph").addProperty("graphSha256", HASH);
        graph.getAsJsonObject("publishedGraph").addProperty("lockSha256", HASH);
        graph.getAsJsonObject("publicationLock").addProperty("lockSha256", HASH);
        QuestCompletionTestSupport.withProgram(body.getAsJsonObject("completionPlan"));
        return new RuntimeResourceView("quest:first", "quest", 4, body, List.of(), List.of());
    }
}
