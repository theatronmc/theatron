package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.google.gson.JsonObject;
import org.bukkit.Location;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class RegionMembershipFlowTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @TempDir Path temp;

    @Test
    void consumesTheSharedMembershipStreamForEnterInsideAndExit() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer("Ada");
        player.teleport(new Location(world, 4, 64, 4));
        ScopedWorkflowStore flows = new ScopedWorkflowStore();
        flows.replaceAll(List.of(flow()));
        List<String> executed = new ArrayList<>();
        var state = new FlowStateStore(temp.toFile());
        var executor = new ScopedWorkflowExecutor(() -> (key, root, event, journal) -> {
            executed.add(key.substring(key.lastIndexOf('/') + 1));
            return java.util.concurrent.CompletableFuture.completedFuture(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.COMPLETED);
        }, flows, state, NpcFlowTriggerRuntimeTest.MAIN, Runnable::run);
        RuntimeRegion region = new RuntimeRegion(
            "direct:placement/" + "piazza", "piazza", "world",
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(16, 0),
                new RuntimeRegion.Vertex(16, 16), new RuntimeRegion.Vertex(0, 16)),
            null, null, null, 0, List.of(), com.apeyron.theatron.api.region.RegionPolicy.neutral());
        RuntimeRegionRuntime runtime = new RuntimeRegionRuntime() {
            @Override public void replaceAll(List<RuntimeRegion> regions) {}
            @Override public List<RuntimeRegion> snapshot() { return List.of(region); }
        };
        FlowListener listener = new FlowListener(flows, executor, () -> runtime, () -> null, state);
        RegionProvider.Position position = new RegionProvider.Position("world", 4, 64, 4);

        listener.onRegionMembership(new RuntimeRegionRuntime.MembershipTransition(
            player.getUniqueId(), position, Set.of("piazza"), Set.of("piazza"), Set.of(), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.OBSERVATION));
        listener.onRegionMembership(new RuntimeRegionRuntime.MembershipTransition(
            player.getUniqueId(), position, Set.of(), Set.of(), Set.of("piazza"), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.OBSERVATION));

        for (var cause : RuntimeRegionRuntime.MembershipCause.values()) {
            if (cause == RuntimeRegionRuntime.MembershipCause.OBSERVATION) continue;
            listener.onRegionMembership(new RuntimeRegionRuntime.MembershipTransition(
                player.getUniqueId(), position, Set.of("piazza"), Set.of("piazza"), Set.of("piazza"), cause));
        }
        assertEquals(List.of("enter", "inside", "exit"), executed);
    }

    private static ScopedWorkflow flow() {
        return new ScopedWorkflow("flow:region/piazza", "region", "piazza", "Piazza", List.of("enter", "inside", "exit").stream().map(type -> {
            var config = new JsonObject(); config.addProperty("cooldownSeconds", 1);
            return new ScopedWorkflow.Trigger(type, "event.region-" + type, config, "module:gameplay/" + type, "called", java.util.Map.of());
        }).toList());
    }
}
