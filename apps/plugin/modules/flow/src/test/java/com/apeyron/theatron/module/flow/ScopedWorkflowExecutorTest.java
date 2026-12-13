package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.google.gson.JsonObject;
import org.bukkit.Location;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.io.File;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import static org.junit.jupiter.api.Assertions.*;

class ScopedWorkflowExecutorTest {
    @Test void playerExitCancelsOnlyTheirCallsAndReplacementCancelsTheRest(@TempDir File directory) {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var alice = server.addPlayer("Alice"); var bob = server.addPlayer("Bob");
            var location = new Location(world, 1, 65, 1); var calls = new ArrayList<CompletableFuture<FlowInvocationContract.Result>>();
            var trigger = new ScopedWorkflow.Trigger("entry", "event.region-enter", new JsonObject(), "module:gameplay/test", "called", Map.of());
            var flow = new ScopedWorkflow("flow:region/town", "region", "town", "Town", List.of(trigger));
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow)); var state = new FlowStateStore(directory);
            var executor = new ScopedWorkflowExecutor(() -> (key, root, event, journal) -> {
                var pending = new CompletableFuture<FlowInvocationContract.Result>(); calls.add(pending); return pending;
            }, store, state, NpcFlowTriggerRuntimeTest.MAIN, Runnable::run);
            executor.run(flow, trigger, alice, location, "Town"); executor.run(flow, trigger, bob, location, "Town");
            executor.cancelPlayer(alice.getUniqueId()); assertTrue(calls.get(0).isCancelled()); assertFalse(calls.get(1).isDone());
            executor.cancelAll(); assertTrue(calls.get(1).isCancelled());
            store.replaceAll(List.of()); executor.run(flow, trigger, bob, location, "Town"); assertEquals(2, calls.size());
        } finally { MockBukkit.unmock(); }
    }
}
