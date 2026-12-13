package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import com.apeyron.theatron.api.runtime.RuntimeDeploymentContext;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.google.gson.JsonParser;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.io.File;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class NpcFlowTriggerRuntimeTest {
    @TempDir File directory;
    static final MainThread MAIN = new MainThread() {
        public void execute(Runnable task) { task.run(); }
        public Registration later(long ticks, Runnable task) { throw new AssertionError(); }
        public Registration repeating(long delay, long period, Runnable task) { throw new AssertionError(); }
    };
    @Test void invokesThePopulationOwnersProgramWithCapturedValuesAndDurableCooldown() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer("Ada");
            var location = new Location(world, 10.5, 64, -2.5);
            String first = "theatron:pop:v1:" + "a".repeat(40), second = "theatron:pop:v1:" + "b".repeat(40);
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow(first), flow(second)));
            var state = new FlowStateStore(directory); state.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            var clock = new AtomicLong(10000); var owners = new ArrayList<String>();
            var quests = mock(com.apeyron.theatron.api.quest.QuestRuntime.class);
            FlowInvocationContract host = (key, root, event, journal) -> {
                assertEquals("called", root); assertEquals(player.getUniqueId(), event.getPlayerId());
                var npc = (EntryValue.ReferenceValue) event.getValues().get("theatron:gameplay.npc");
                owners.add(npc.getKey()); assertEquals("theatron:npc", npc.getKind());
                assertEquals(new EntryValue.IntegerValue(-3), event.getValues().get("theatron:gameplay.z"));
                assertEquals(new EntryValue.StringValue("Ada"), event.getValues().get("theatron:gameplay.playername"));
                return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            };
            var executor = new ScopedWorkflowExecutor(() -> host, store, state, MAIN, Runnable::run);
            var runtime = new NpcFlowTriggerRuntime(store, executor, state, () -> quests, clock::get, MAIN, Runnable::run);
            runtime.npcRightClick(first, "Merchant", player, location);
            runtime.npcRightClick(first, "Merchant", player, location);
            runtime.npcRightClick(second, "Artisan", player, location);
            assertEquals(List.of(first, second), owners);
            verify(quests, times(2)).npcInteracted(eq(player.getUniqueId()), eq(first), startsWith("npc-interaction:"));
            var restarted = new FlowStateStore(directory);
            restarted.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            var next = new NpcFlowTriggerRuntime(store, new ScopedWorkflowExecutor(() -> host, store, restarted, MAIN, Runnable::run), restarted, () -> null, clock::get, MAIN, Runnable::run);
            next.npcRightClick(first, "Merchant", player, location); assertEquals(2, owners.size());
            clock.addAndGet(1000); next.npcRightClick(first, "Merchant", player, location); assertEquals(3, owners.size());
            store.replaceAll(List.of(flow(first))); next.npcRightClick(second, "Artisan", player, location); assertEquals(3, owners.size());
        } finally { MockBukkit.unmock(); }
    }
    @Test void replacementDuringQueuedAdmissionCannotRunTheRemovedWorkflow() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer(); var queued = new ArrayList<Runnable>();
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow("actor:ada")));
            var state = new FlowStateStore(directory);
            FlowInvocationContract host = (key, root, event, journal) -> { fail("Removed workflow executed"); return null; };
            var runtime = new NpcFlowTriggerRuntime(store, new ScopedWorkflowExecutor(() -> host, store, state, MAIN, Runnable::run), state, () -> null, () -> 10000, MAIN, queued::add);
            runtime.npcRightClick("actor:ada", "Ada", player, new Location(world, 0, 65, 0));
            store.replaceAll(List.of()); queued.forEach(Runnable::run);
        } finally { MockBukkit.unmock(); }
    }
    @Test void eachNpcStartRunsItsOwnProgramUnderItsOwnCooldownAndOnlyRightClickIsAnInteraction() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer("Ada");
            var location = new Location(world, 0, 65, 0);
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow("actor:ada")));
            var state = new FlowStateStore(directory); state.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            var clock = new AtomicLong(10000); var programs = new ArrayList<String>(); var interactions = new ArrayList<FlowTriggerRuntime.NpcInteraction>();
            var quests = mock(com.apeyron.theatron.api.quest.QuestRuntime.class);
            FlowInvocationContract host = (key, root, event, journal) -> {
                programs.add(key); return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
            };
            var runtime = new NpcFlowTriggerRuntime(store, new ScopedWorkflowExecutor(() -> host, store, state, MAIN, Runnable::run), state, () -> quests, clock::get, MAIN, Runnable::run);
            runtime.onNpcRightClick(interactions::add);
            runtime.npcRightClick("actor:ada", "Ada", player, location);
            for (int attempt = 0; attempt < 2; attempt++) {
                runtime.npcLeftClick("actor:ada", "Ada", player, location);
                runtime.npcDamaged("actor:ada", "Ada", player, location);
                runtime.npcProximity("actor:ada", "Ada", player, location);
            }
            assertEquals(List.of(program("actor:ada", "right-click"), program("actor:ada", "left-click"),
                program("actor:ada", "damaged"), program("actor:ada", "proximity")), programs);
            clock.addAndGet(1000);
            runtime.npcLeftClick("actor:ada", "Ada", player, location);
            runtime.npcDamaged("actor:ada", "Ada", player, location);
            runtime.npcProximity("actor:ada", "Ada", player, location);
            assertEquals(List.of(program("actor:ada", "left-click"), program("actor:ada", "damaged")), programs.subList(4, programs.size()));
            clock.addAndGet(29000); runtime.npcProximity("actor:ada", "Ada", player, location);
            assertEquals(program("actor:ada", "proximity"), programs.getLast());
            verify(quests, times(1)).npcInteracted(eq(player.getUniqueId()), eq("actor:ada"), startsWith("npc-interaction:"));
            assertEquals(1, interactions.size());
        } finally { MockBukkit.unmock(); }
    }
    @Test void startsWithoutACooldownWaitOneSecondAndProximityThirty() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer("Ada");
            var location = new Location(world, 0, 65, 0);
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(npc("actor:ada", trigger("actor:ada", "right-click", "{}"),
                trigger("actor:ada", "left-click", "{}"), trigger("actor:ada", "damaged", "{}"), trigger("actor:ada", "proximity", "{}"))));
            var state = new FlowStateStore(directory); state.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            var clock = new AtomicLong(10000); var programs = new ArrayList<String>();
            var runtime = runtime(store, state, clock::get, programs);
            fireEveryStart(runtime, player, location);
            clock.set(10999); fireEveryStart(runtime, player, location);
            assertEquals(List.of(program("actor:ada", "right-click"), program("actor:ada", "left-click"),
                program("actor:ada", "damaged"), program("actor:ada", "proximity")), programs);
            clock.set(11000); fireEveryStart(runtime, player, location);
            assertEquals(List.of(program("actor:ada", "right-click"), program("actor:ada", "left-click"),
                program("actor:ada", "damaged")), programs.subList(4, programs.size()));
            clock.set(39999); runtime.npcProximity("actor:ada", "Ada", player, location); assertEquals(7, programs.size());
            clock.set(40000); runtime.npcProximity("actor:ada", "Ada", player, location);
            assertEquals(program("actor:ada", "proximity"), programs.getLast());
        } finally { MockBukkit.unmock(); }
    }
    @Test void aRightClickCooldownStoredBeforeTheOtherNpcStartsStillHolds() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer("Ada");
            var location = new Location(world, 0, 65, 0);
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow("actor:ada")));
            var older = new FlowStateStore(directory); older.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            // Written by a plugin from before Sprint 154e-2, in the key format it used for right-click.
            assertTrue(older.tryDelay("right-click:deployment-a:" + player.getUniqueId() + ":actor:ada:start:npc:right-click", 10000, 70000));
            var state = new FlowStateStore(directory); state.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            var clock = new AtomicLong(20000); var programs = new ArrayList<String>();
            var runtime = runtime(store, state, clock::get, programs);
            runtime.npcRightClick("actor:ada", "Ada", player, location);
            runtime.npcLeftClick("actor:ada", "Ada", player, location);
            assertEquals(List.of(program("actor:ada", "left-click")), programs);
            clock.set(70000); runtime.npcRightClick("actor:ada", "Ada", player, location);
            assertEquals(program("actor:ada", "right-click"), programs.getLast());
        } finally { MockBukkit.unmock(); }
    }
    @Test void retiringPreviousDeploymentsKeepsTheCurrentCooldownOfEveryNpcStart() {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("world"); var player = server.addPlayer("Ada");
            var location = new Location(world, 0, 65, 0);
            var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow("actor:ada")));
            var state = new FlowStateStore(directory); state.activateDeployment(RuntimeDeploymentContext.active("deployment-a"));
            var clock = new AtomicLong(10000); var programs = new ArrayList<String>();
            var runtime = runtime(store, state, clock::get, programs);
            fireEveryStart(runtime, player, location); assertEquals(4, programs.size());
            state.retirePreviousDeployments("deployment-a");
            clock.set(10500); fireEveryStart(runtime, player, location);
            assertEquals(4, programs.size());
        } finally { MockBukkit.unmock(); }
    }
    @Test void proximityRadiiListTheNpcOwnersWhoseWorkflowStartsOnProximity() {
        var store = new ScopedWorkflowStore(); store.replaceAll(List.of(flow("actor:ada"),
            npc("actor:bob", trigger("actor:bob", "right-click", "{\"cooldownSeconds\":1}")),
            npc("actor:cy", trigger("actor:cy", "proximity", "{\"radius\":99}")),
            npc("actor:dee", trigger("actor:dee", "proximity", "{\"cooldownSeconds\":30}")),
            npc("actor:eve", trigger("actor:eve", "proximity", "{\"radius\":0}")),
            // Only the npc scope has NPC owners, whatever start a workflow of another scope carries.
            scoped("point", "poi:well", new ScopedWorkflow.Trigger("start:point:proximity", "event.point-proximity",
                JsonParser.parseString("{\"radius\":5}").getAsJsonObject(), program("poi:well", "point-proximity"), "called", Map.of())),
            scoped("region", "square", trigger("square", "proximity", "{\"radius\":5}"))));
        var state = new FlowStateStore(directory);
        var runtime = new NpcFlowTriggerRuntime(store, new ScopedWorkflowExecutor(() -> null, store, state, MAIN, Runnable::run), state, () -> null, () -> 0, MAIN, Runnable::run);
        var radii = runtime.npcProximityRadii();
        assertEquals(Map.of("actor:ada", 6, "actor:cy", 16, "actor:dee", 4, "actor:eve", 1), radii);
        assertSame(radii, runtime.npcProximityRadii());
        store.replaceAll(List.of(npc("actor:bob", trigger("actor:bob", "proximity", "{\"radius\":8}"))));
        assertEquals(Map.of("actor:bob", 8), runtime.npcProximityRadii());
    }
    private static NpcFlowTriggerRuntime runtime(ScopedWorkflowStore store, FlowStateStore state, LongSupplier clock, List<String> programs) {
        FlowInvocationContract host = (key, root, event, journal) -> {
            programs.add(key); return CompletableFuture.completedFuture(FlowInvocationContract.Result.COMPLETED);
        };
        return new NpcFlowTriggerRuntime(store, new ScopedWorkflowExecutor(() -> host, store, state, MAIN, Runnable::run), state, () -> null, clock, MAIN, Runnable::run);
    }
    private static void fireEveryStart(NpcFlowTriggerRuntime runtime, Player player, Location location) {
        runtime.npcRightClick("actor:ada", "Ada", player, location);
        runtime.npcLeftClick("actor:ada", "Ada", player, location);
        runtime.npcDamaged("actor:ada", "Ada", player, location);
        runtime.npcProximity("actor:ada", "Ada", player, location);
    }
    private static ScopedWorkflow flow(String owner) {
        return npc(owner, trigger(owner, "right-click", "{\"cooldownSeconds\":1}"), trigger(owner, "left-click", "{\"cooldownSeconds\":1}"),
            trigger(owner, "damaged", "{\"cooldownSeconds\":1}"), trigger(owner, "proximity", "{\"radius\":6,\"cooldownSeconds\":30}"));
    }
    private static ScopedWorkflow npc(String owner, ScopedWorkflow.Trigger... triggers) { return scoped("npc", owner, triggers); }
    private static ScopedWorkflow scoped(String scope, String owner, ScopedWorkflow.Trigger... triggers) {
        return new ScopedWorkflow("flow:" + scope + "/" + owner, scope, owner, "Merchant", List.of(triggers));
    }
    private static ScopedWorkflow.Trigger trigger(String owner, String type, String config) {
        return new ScopedWorkflow.Trigger("start:npc:" + type, "event.npc-" + type, JsonParser.parseString(config).getAsJsonObject(),
            program(owner, type), "called", Map.of());
    }
    private static String program(String owner, String type) { return "module:gameplay/" + owner + "/" + type; }
}
