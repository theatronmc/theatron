package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;

final class GlobalWorkflowJournalTest {
    @TempDir Path directory;
    private GlobalWorkflow flow() { return new GlobalWorkflow("module:global/test", "flow-page:page", "Page", "called", Map.of(), Map.of(), Set.of("command")); }
    private GameplayEventRouter.Occurrence event(String id) { return new GameplayEventRouter.Occurrence(id, GameplayEventRouter.EventType.VARIABLE_CHANGE, null, Map.of("variableKey", "story:trigger", "newValue", 1)); }
    private GlobalWorkflowJournal journal() { return new GlobalWorkflowJournal(new FlowStateStore(directory.toFile()), Runnable::run, () -> null, flow(), event("one"), Set.of()); }
    @Test void restartReplaysTheExactErrorBranchAndCapturedInputs() {
        var inputs = Map.<String, EntryValue>of("theatron:player.command_text", new EntryValue.StringValue("say captured"));
        try (var first = journal()) {
            assertEquals(Admission.Execute.INSTANCE, first.begin("step", "command").toCompletableFuture().join());
            assertTrue(first.complete("step", new ExecutionOutcome.Completed("error", Map.of()), inputs).toCompletableFuture().join());
        }
        try (var restarted = journal()) {
            var replay = assertInstanceOf(Admission.Replay.class, restarted.begin("step", "command").toCompletableFuture().join());
            assertEquals("error", replay.getOutcome().getOutput()); assertEquals(inputs, replay.getInputs());
        }
    }
    @Test void interruptedOperationCannotBeRepeatedAfterRestart() {
        var first = journal();
        assertEquals(Admission.Execute.INSTANCE, first.begin("step", "command").toCompletableFuture().join());
        try (var restarted = journal()) { assertEquals(Admission.Refuse.INSTANCE, restarted.begin("step", "command").toCompletableFuture().join()); }
        first.close();
    }
    @Test void objectiveLockedAfterEventArrivalCannotBeCreditedAtExecution() {
        var quests = (QuestRuntime) java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { QuestRuntime.class },
            (proxy, method, args) -> { if (method.getName().equals("blockedProgressVariables")) return Set.of("story:locked"); throw new UnsupportedOperationException(method.getName()); });
        var flow = new GlobalWorkflow("module:global/locked", "page", "Page", "called", Map.of(), Map.of("write", "story:locked"), Set.of("write"));
        try (var journal = new GlobalWorkflowJournal(new FlowStateStore(directory.toFile()), Runnable::run, () -> quests, flow, event("late"), Set.of())) {
            assertEquals(Admission.StopBranch.INSTANCE, journal.begin("step", "write").toCompletableFuture().join());
        }
    }

    @Test void oneOccurrenceCannotAdvanceTheObjectiveUnlockedByItsFirstSubscription() {
        var unlocked = new AtomicBoolean(); var secondCredits = new AtomicInteger();
        var quests = (QuestRuntime) java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] { QuestRuntime.class },
            (proxy, method, args) -> { if (method.getName().equals("blockedProgressVariables")) return unlocked.get() ? Set.of() : Set.of("story:second"); throw new UnsupportedOperationException(method.getName()); });
        try (var h = new WorkflowTestHarness(directory, () -> null, () -> quests)) {
            var first = new GlobalWorkflow("module:global/first", "page", "First", "called", Map.of(), Map.of("write", "story:first"), Set.of("write"));
            var second = new GlobalWorkflow("module:global/second", "page", "Second", "called", Map.of(), Map.of("write", "story:second"), Set.of("write"));
            h.router.publish(GameplaySubscriberCatalog.builder().add(GameplayEventRouter.EventType.VARIABLE_CHANGE, "story:trigger", first, "first")
                .add(GameplayEventRouter.EventType.VARIABLE_CHANGE, "story:trigger", second, "second").build());
            h.execute = call -> {
                var admission = call.journal().begin("step", "write").toCompletableFuture().join();
                if (admission == Admission.Execute.INSTANCE) {
                    if (call.graph().equals(first.key())) unlocked.set(true); else secondCredits.incrementAndGet();
                    assertTrue(call.journal().complete("step", new ExecutionOutcome.Completed("out", Map.of()), Map.of()).toCompletableFuture().join());
                } else assertEquals(Admission.StopBranch.INSTANCE, admission);
                return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            };
            h.router.emit(event("one")); assertEquals(0, secondCredits.get());
            h.router.emit(event("two")); assertEquals(1, secondCredits.get()); assertEquals(4, h.calls.size());
        }
    }
}
