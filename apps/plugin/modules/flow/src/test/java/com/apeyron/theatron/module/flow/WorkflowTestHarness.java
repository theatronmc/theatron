package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.runtime.*;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.*;

/** Tests the module seam; real graph qualification/execution is covered by API, host and live tests. */
final class WorkflowTestHarness implements AutoCloseable {
    record Call(String graph, EventOccurrence event, InvocationJournal journal) {}
    final List<Call> calls = new ArrayList<>();
    Function<Call, CompletionStage<FlowInvocationContract.Result>> execute = call -> CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
    final FlowStateStore state;
    final GlobalWorkflowExecutor executor;
    final GameplayEventRouter router;
    final GameplayFlowMaterializer materializer;
    final MainThread main = new MainThread() {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delay, Runnable task) { throw new UnsupportedOperationException(); }
        @Override public Registration repeating(long delay, long period, Runnable task) { throw new UnsupportedOperationException(); }
    };
    WorkflowTestHarness(Path directory) { this(directory, () -> null, () -> null); }
    WorkflowTestHarness(Path directory, Supplier<com.apeyron.theatron.api.story.StoryState> story, Supplier<QuestRuntime> quests) {
        state = new FlowStateStore(directory.toFile());
        executor = new GlobalWorkflowExecutor(() -> (graph, root, event, journal) -> {
            var call = new Call(graph, event, journal); calls.add(call); return execute.apply(call);
        }, quests, state, main, Runnable::run);
        router = new GameplayEventRouter(executor, main, story, Runnable::run, quests);
        materializer = new GameplayFlowMaterializer(router, executor);
    }
    static JsonObject body(String nodeType, String eventType, String filter) {
        return JsonParser.parseString("""
            {"triggers":[{"id":"event","nodeType":"%s","config":{"eventType":"%s",%s},
              "ownerKey":"flow-page:page","ownerLabel":"Page","program":{"key":"module:global/fixture","root":"called"},
              "rewards":{},"writes":{},"durableNodes":[]}]}
            """.formatted(nodeType, eventType, filter)).getAsJsonObject();
    }
    static RuntimeResourceView view(JsonObject body) { return new RuntimeResourceView("direct:component/server:flow-book", "theatron:flow.book", 3, body, List.of(), List.of()); }
    static RuntimeResourceView graph() {
        return new RuntimeResourceView("module:global/fixture", "theatron:flow.graph", 1,
            JsonParser.parseString("{\"compiled\":{\"nodes\":[{\"id\":\"called\",\"entryId\":\"theatron:gameplay.global-called\"}]}}").getAsJsonObject(), List.of(), List.of());
    }
    static RuntimeMaterializationContext context() { return RuntimeMaterializationContext.local().withResources((kind, key) -> kind.equals(graph().kind()) && key.equals(graph().key()) ? Optional.of(graph()) : Optional.empty()); }
    void publish(JsonObject body) throws Exception { materializer.prepare(context(), List.of(view(body))).publish(); }
    @Override public void close() { router.close(); executor.cancelAll(); }
}
