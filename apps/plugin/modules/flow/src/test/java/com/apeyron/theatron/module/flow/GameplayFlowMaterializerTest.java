package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.flow.GameplayEventData;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import com.apeyron.theatron.api.runtime.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import static org.junit.jupiter.api.Assertions.*;

final class GameplayFlowMaterializerTest {
    @TempDir Path directory;
    @Test void validatesProgramRootsBeforeChangingTheActiveCatalog() throws Exception {
        try (var h = new WorkflowTestHarness(directory)) {
            var body = WorkflowTestHarness.body("event.variable-changed", "story.variable-changed", "\"variableKey\":\"story:trigger\"");
            var prepared = h.materializer.prepare(WorkflowTestHarness.context(), List.of(WorkflowTestHarness.view(body)));
            prepared.apply(); assertEquals(0, h.router.subscriberCount()); prepared.publish(); assertEquals(1, h.router.subscriberCount());
            assertThrows(InvalidRuntimeResourceException.class, () -> h.materializer.prepare(RuntimeMaterializationContext.local(), List.of(WorkflowTestHarness.view(body))));
            body.getAsJsonArray("triggers").get(0).getAsJsonObject().getAsJsonObject("program").addProperty("root", "missing");
            assertThrows(InvalidRuntimeResourceException.class, () -> h.materializer.prepare(WorkflowTestHarness.context(), List.of(WorkflowTestHarness.view(body))));
            assertEquals(1, h.router.subscriberCount());
            assertThrows(InvalidRuntimeResourceException.class, () -> h.materializer.prepare(WorkflowTestHarness.context(), List.of(
                new RuntimeResourceView("book", "theatron:flow.book", 2, body, List.of(), List.of()))));
        }
    }
    @Test void serializesServerOccurrencesAndSuppressesDuplicateDelivery() throws Exception {
        try (var h = new WorkflowTestHarness(directory)) {
            h.publish(WorkflowTestHarness.body("event.variable-changed", "story.variable-changed", "\"variableKey\":\"story:trigger\""));
            var pending = new CompletableFuture<FlowInvocationContract.Result>();
            h.execute = call -> h.calls.size() == 1 ? pending : CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            var first = new GameplayEventRouter.Occurrence("one", GameplayEventRouter.EventType.VARIABLE_CHANGE, null, Map.of("variableKey", "story:trigger", "newValue", 1));
            h.router.emit(first); h.router.emit(first);
            h.router.emit(new GameplayEventRouter.Occurrence("two", GameplayEventRouter.EventType.VARIABLE_CHANGE, null, Map.of("variableKey", "story:trigger", "newValue", 2)));
            assertEquals(1, h.calls.size()); assertNull(h.calls.getFirst().event().getPlayerId());
            pending.complete(FlowInvocationContract.Result.COMPLETED);
            assertEquals(2, h.calls.size()); assertNull(h.calls.getLast().event().getPlayerId());
        }
    }
    @Test void forwardsTypedValuesToOnlyTheMatchingPageAndReusesTheDurableJournal() throws Exception {
        String digest = "a".repeat(64), key = "module:global/" + digest;
        var body = WorkflowTestHarness.body("extension.entry", GameplayEventSink.EXTENSION_EVENT, "\"pageDigest\":\"" + digest + "\"");
        var trigger = body.getAsJsonArray("triggers").get(0).getAsJsonObject();
        trigger.getAsJsonObject("program").addProperty("key", key);
        trigger.getAsJsonArray("durableNodes").add("command");
        var graph = WorkflowTestHarness.graph().body();
        graph.getAsJsonObject("compiled").getAsJsonArray("nodes").add(com.google.gson.JsonParser.parseString(
            "{\"id\":\"command\",\"entryId\":\"theatron:player.command\"}"));
        var context = RuntimeMaterializationContext.local().withResources((kind, resourceKey) -> {
            if (!kind.equals("theatron:flow.graph") || !(resourceKey.equals(key) || resourceKey.equals("flow-page-extension-trigger/" + digest)))
                return Optional.empty();
            return Optional.of(new RuntimeResourceView(resourceKey, kind, 1, graph, List.of(), List.of()));
        });
        var event = new GameplayEventSink.Occurrence("extension-event-one", GameplayEventSink.EXTENSION_EVENT, null, null,
            Map.of("pageDigest", digest, "extension.output", "out", "extension.0", "Hello"));
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        try (var first = new WorkflowTestHarness(directory)) {
            first.materializer.prepare(context, List.of(WorkflowTestHarness.view(body))).publish();
            first.execute = call -> {
                var captured = (EntryValue.StructuredValue) call.event().getValues().get("theatron:gameplay.event");
                assertEquals("Hello", GameplayEventData.read(captured.getValue().getAsJsonObject(), "extension.0", "string"));
                assertEquals(Admission.Execute.INSTANCE, call.journal().begin("step", "command").toCompletableFuture().join());
                assertTrue(call.journal().complete("step", new ExecutionOutcome.Completed("out", Map.of()), Map.of()).toCompletableFuture().join());
                calls.incrementAndGet();
                return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            };
            first.router.emit(new GameplayEventSink.Occurrence("other-page", GameplayEventSink.EXTENSION_EVENT, null, null,
                Map.of("pageDigest", "b".repeat(64), "extension.output", "out")));
            first.router.emit(event);
            first.router.emit(event);
            assertEquals(1, first.calls.size());
        }
        try (var restarted = new WorkflowTestHarness(directory)) {
            restarted.materializer.prepare(context, List.of(WorkflowTestHarness.view(body))).publish();
            restarted.execute = call -> {
                assertInstanceOf(Admission.Replay.class, call.journal().begin("step", "command").toCompletableFuture().join());
                return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            };
            restarted.router.emit(event);
            assertEquals(1, restarted.calls.size());
        }
        assertEquals(1, calls.get());
    }

    @Test void publishingBindsCommittedStoryChangesAndRetirementUnsubscribes() throws Exception {
        var listener = new java.util.concurrent.atomic.AtomicReference<java.util.function.Consumer<com.apeyron.theatron.api.story.StoryState.CommittedChange>>();
        var state = (com.apeyron.theatron.api.story.StoryState) java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
            new Class<?>[] { com.apeyron.theatron.api.story.StoryState.class }, (proxy, method, args) -> {
                if (!method.getName().equals("subscribe")) throw new UnsupportedOperationException(method.getName());
                assertEquals(Set.of("story:trigger"), args[0]);
                @SuppressWarnings("unchecked") var callback = (java.util.function.Consumer<com.apeyron.theatron.api.story.StoryState.CommittedChange>) args[1];
                listener.set(callback);
                return (com.apeyron.theatron.api.Registration) () -> listener.compareAndSet(callback, null);
            });
        try (var h = new WorkflowTestHarness(directory, () -> state, () -> null)) {
            h.publish(WorkflowTestHarness.body("event.variable-changed", "story.variable-changed", "\"variableKey\":\"story:trigger\""));
            listener.get().accept(new com.apeyron.theatron.api.story.StoryState.CommittedChange(null, "story:trigger",
                new com.apeyron.theatron.api.story.StoryValues.IntegerValue(1), 1, new com.apeyron.theatron.api.story.StoryValues.IntegerValue(0)));
            assertEquals(1, h.calls.size());
            h.router.clear(); assertNull(listener.get());
        }
    }

    @Test void replacementCancelsTheOldInvocationAndCompensationRestoresSubscriptions() throws Exception {
        try (var h = new WorkflowTestHarness(directory)) {
            var body = WorkflowTestHarness.body("event.variable-changed", "story.variable-changed", "\"variableKey\":\"story:trigger\"");
            h.publish(body);
            var pending = new CompletableFuture<FlowInvocationContract.Result>(); h.execute = call -> pending;
            h.router.emit(new GameplayEventRouter.Occurrence("one", GameplayEventRouter.EventType.VARIABLE_CHANGE, null, Map.of("variableKey", "story:trigger", "newValue", 1)));
            var removal = h.materializer.prepare(WorkflowTestHarness.context(), List.of()); removal.publish();
            assertTrue(pending.isCancelled()); assertEquals(0, h.router.subscriberCount());
            removal.compensate(WorkflowTestHarness.context(), List.of(WorkflowTestHarness.view(body)));
            assertEquals(1, h.router.subscriberCount());
        }
    }
}
