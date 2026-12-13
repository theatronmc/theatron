package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldModule;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent.DamageCause;
import org.bukkit.event.entity.EntityDeathEvent;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Item programs that deal damage, through real verified JARs, the real coordinator and World's
 * confirmed damage. The binding reservation and the causation depth cap are proven separately:
 * one binding cannot re-enter itself while it runs, whatever causation says; two bindings of one
 * Item re-trigger each other across ticks, which only the depth cap stops.
 */
final class ItemAbilityRecursionGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String DAMAGE = "theatron:world.damage-entity";

    @Test void theReservationStopsAProgramReenteringItselfWhileObserversSeeItsHit(@TempDir Path directory) throws Exception {
        run(directory, Map.of("strike", program("strike", 0, 1, "1.0")), stage -> {
            var attacker = stage.attacker(); var victim = stage.victim(20);
            stage.hit(attacker, victim); stage.server.getScheduler().performTicks(100);
            // One generated hit: it arrived while the program that dealt it was still running.
            assertEquals(19, victim.getHealth(), 1e-9);
            assertEquals(2, stage.events(victim).size(), "an unrelated Paper listener sees the native and the generated hit");
            assertEquals(2, stage.hits.size());
            assertTrue(stage.hits.getFirst().causation().isEmpty(), "a native hit has no causation");
            var generated = stage.hits.getLast().causation().orElseThrow();
            assertEquals(1, generated.depth()); assertEquals(Optional.of(DAMAGE), generated.ability());
            assertEquals(Optional.of(ITEM), generated.item()); assertEquals(Optional.of("strike"), generated.binding());
            assertEquals(OptionalDouble.of(1), stage.hits.getLast().damage());
            // The host logs every submitted operation; nothing here failed or was refused.
            assertTrue(stage.diagnostics.stream().noneMatch(message -> message.contains("failed")), stage.diagnostics.toString());
        });
    }

    @Test void twoBindingsThatRetriggerEachOtherStopAtDepthFourWithADiagnostic(@TempDir Path directory) throws Exception {
        // Staggered waits keep each binding idle when the other's damage lands, so the chain alternates.
        run(directory, Map.of("strike", program("strike", 1, 1, "1.0"), "echo", program("echo", 3, 1, "1.0")), stage -> {
            var attacker = stage.attacker(); var victim = stage.victim(20);
            stage.hit(attacker, victim); stage.server.getScheduler().performTicks(400);
            // Depths 1 (both bindings, from the native hit), 2, 3 and 4 landed; depth 5 was refused.
            assertEquals(15, victim.getHealth(), 1e-9);
            assertEquals(6, stage.events(victim).size(), "every generated hit reached unrelated listeners");
            var generated = stage.hits.stream().skip(1).map(hit -> hit.causation().orElseThrow()).toList();
            assertEquals(List.of(1, 1, 2, 3, 4), generated.stream().map(AbilityCausation::depth).toList());
            assertEquals(List.of("strike", "echo", "strike", "echo", "strike"),
                generated.stream().map(cause -> cause.binding().orElseThrow()).toList());
            assertEquals(1, generated.stream().map(AbilityCausation::chainId).distinct().count(), "one chain from one native hit");
            assertEquals(1, stage.diagnostics.stream().filter(message -> message.contains("execution.action-failed")
                && message.contains("world.damage-entity-denied")).count(), stage.diagnostics.toString());
        });
    }

    @Test void identicalGeneratedHitsInOneChainReachItemObserversOnce(@TempDir Path directory) throws Exception {
        run(directory, Map.of("strike", program("strike", 0, 2, "1.0")), stage -> {
            var attacker = stage.attacker(); var victim = stage.victim(20);
            stage.hit(attacker, victim); stage.server.getScheduler().performTicks(100);
            assertEquals(18, victim.getHealth(), 1e-9);
            assertEquals(3, stage.events(victim).size(), "both generated hits were raised and observed by Paper listeners");
            assertEquals(2, stage.hits.size(), "the second identical generated hit is a duplicate within the chain");
            var other = stage.victim(20);
            stage.hit(attacker, other); stage.server.getScheduler().performTicks(100);
            assertEquals(4, stage.hits.size(), "a new native hit starts a new chain");
            assertNotEquals(stage.hits.get(1).causation().orElseThrow().chainId(), stage.hits.get(3).causation().orElseThrow().chainId());
        });
    }

    @Test void killsComeFromRealDeathsNotFromDamageThatShouldHaveKilled(@TempDir Path directory) throws Exception {
        run(directory, Map.of("strike", program("strike", 0, 1, "20.0")), stage -> {
            var attacker = stage.attacker();
            var slain = stage.victim(3);
            stage.hit(attacker, slain); stage.server.getScheduler().performTicks(100);
            assertEquals(0, slain.getHealth());
            assertEquals(1, stage.kills.size());
            var kill = stage.kills.getFirst();
            assertEquals(slain.getUniqueId(), ((ItemEventsContract.Entity) kill.target().orElseThrow()).entityId());
            assertEquals(1, kill.causation().orElseThrow().depth(), "the kill carries the killing hit's causation");
            assertEquals(Optional.of("strike"), kill.causation().orElseThrow().binding());

            // A protection provider refuses ability damage: nothing is dealt, nothing dies, the refusal is diagnosed.
            var protectedVictim = stage.victim(3);
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) {
                    if (AbilityCausation.current().isPresent() && event.getEntity().getUniqueId().equals(protectedVictim.getUniqueId()))
                        event.setCancelled(true);
                }
            };
            stage.server.getPluginManager().registerEvents(protection, stage.plugin);
            stage.hit(attacker, protectedVictim); stage.server.getScheduler().performTicks(100);
            HandlerList.unregisterAll(protection);
            assertEquals(3, protectedVictim.getHealth(), 1e-9);
            assertTrue(stage.events(protectedVictim).getLast().isCancelled(), "the refused ability hit was still observable");
            assertEquals(1, stage.kills.size());
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("world.damage-entity-cancelled")), stage.diagnostics.toString());

            // Lethal damage whose death another plugin prevents is no kill.
            var spared = stage.victim(3);
            Listener mercy = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void spare(EntityDeathEvent event) {
                    if (event.getEntity().getUniqueId().equals(spared.getUniqueId())) event.setCancelled(true);
                }
            };
            stage.server.getPluginManager().registerEvents(mercy, stage.plugin);
            stage.hit(attacker, spared); stage.server.getScheduler().performTicks(100);
            HandlerList.unregisterAll(mercy);
            assertEquals(1, stage.kills.size());
        });
    }

    /** HIT root, admission, optional wait, then {@code strikes} damage nodes on the hit entity. */
    private static JsonObject program(String binding, int waitSeconds, int strikes, String amount) {
        var order = new ArrayList<>(List.of("\"hit\"", "\"use\""));
        var nodes = new ArrayList<String>();
        nodes.add("""
            {"id":"hit","entryId":"theatron:item.hit","configuration":{"item":{"kind":"theatron:item","key":"%s"}},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]}"""
            .formatted(KEY));
        String first = waitSeconds > 0 ? "wait" : "damage1";
        nodes.add("""
            {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"%s"},"bindingId":"%s"},"execution":[{"output":"out","node":"%s","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"hit","output":"details"}]}"""
            .formatted(KEY, binding, first));
        if (waitSeconds > 0) {
            order.add("\"wait\"");
            nodes.add("""
                {"id":"wait","entryId":"theatron:gameplay.wait","configuration":{"seconds":%d},"execution":[{"output":"out","node":"damage1","input":"in"}],"inputs":[]}"""
                .formatted(waitSeconds));
        }
        nodes.add("""
            {"id":"amount","entryId":"theatron:logic.binary64","configuration":{"value":"%s"},"execution":[],"inputs":[]}""".formatted(amount));
        for (int strike = 1; strike <= strikes; strike++) {
            order.add("\"damage" + strike + "\"");
            String next = strike < strikes ? "[{\"output\":\"out\",\"node\":\"damage" + (strike + 1) + "\",\"input\":\"in\"}]" : "[]";
            nodes.add("""
                {"id":"damage%d","entryId":"%s","configuration":{},"execution":%s,"inputs":[{"context":"theatron:world.entity","node":"hit","output":"actionTarget"},{"context":"theatron:world.amount","node":"amount","output":"result"}]}"""
                .formatted(strike, DAMAGE, next));
        }
        return JsonParser.parseString("{\"protocol\":1,\"scope\":\"player\",\"executionOrder\":" + order
            + ",\"nodes\":[" + String.join(",", nodes) + "]}").getAsJsonObject();
    }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        final ServerMock server; final org.bukkit.plugin.Plugin plugin; final org.bukkit.World world;
        final ActiveContentRuntime active; final AtomicInteger tick;
        final List<ItemEventsContract.Occurrence> hits = new ArrayList<>();
        final List<ItemEventsContract.Occurrence> kills = new ArrayList<>();
        final List<EntityDamageByEntityEvent> events = new ArrayList<>();
        final List<String> diagnostics;
        Stage(ServerMock server, org.bukkit.plugin.Plugin plugin, org.bukkit.World world, ActiveContentRuntime active,
              AtomicInteger tick, List<String> diagnostics) {
            this.server = server; this.plugin = plugin; this.world = world; this.active = active; this.tick = tick; this.diagnostics = diagnostics;
        }
        PlayerMock attacker() {
            var attacker = server.addPlayer();
            attacker.getInventory().setItemInMainHand(active.createItem(KEY, 1));
            return attacker;
        }
        PaperDamage.Zombie victim(double health) {
            var victim = PaperDamage.zombie(server, new Location(world, 1, 64, 1));
            victim.setHealth(health);
            return victim;
        }
        /** A native melee hit: Paper's event only, as the attacker's own swing would raise it. */
        void hit(PlayerMock attacker, org.bukkit.entity.LivingEntity victim) {
            tick.incrementAndGet();
            server.getPluginManager().callEvent(new EntityDamageByEntityEvent(attacker, victim, DamageCause.ENTITY_ATTACK, 1));
        }
        List<EntityDamageByEntityEvent> events(org.bukkit.entity.Entity victim) {
            return events.stream().filter(event -> event.getEntity().getUniqueId().equals(victim.getUniqueId())).toList();
        }
    }

    private static void run(Path directory, Map<String, JsonObject> programs, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("recursion");
            var plugin = MockBukkit.createMockPlugin();
            var diagnostics = new ArrayList<String>();
            plugin.getLogger().addHandler(new java.util.logging.Handler() {
                @Override public void publish(java.util.logging.LogRecord record) {
                    if (record.getMessage() != null && record.getMessage().startsWith("[Extensions]")) diagnostics.add(record.getMessage());
                }
                @Override public void flush() {}
                @Override public void close() {}
            });
            var tick = new AtomicInteger();
            var items = StatefulContentFixture.paperItems();
            var active = new ActiveContentRuntime(items, ContentRuntimeFixture.plan());
            try (var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                server.getPluginManager().registerEvents(runtime, plugin);
                modules.provideCapability(ItemReadContract.CAPABILITY, runtime);
                modules.provideCapability(ItemEventsContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(com.apeyron.theatron.api.content.FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(ItemInteractionContract.CAPABILITY, runtime);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, runtime);
                modules.provideCapability(ItemChargeContract.CAPABILITY, runtime);
                modules.provideCapability(ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.flow.GameplayEventSink.CAPABILITY, occurrence -> {});
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { fail("No message action expected"); }
                });
                var main = new MainThread() {
                    @Override public void execute(Runnable task) { task.run(); }
                    @Override public Registration later(long delay, Runnable task) {
                        var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
                    }
                    @Override public Registration repeating(long delay, long period, Runnable task) {
                        var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
                    }
                };
                var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
                when(context.dataFolder()).thenReturn(directory.toFile());
                when(context.logger()).thenReturn(plugin.getLogger());
                when(context.mainThread()).thenReturn(main);
                when(context.capabilities().provide(any(), any())).thenAnswer(call ->
                    modules.provideCapability(call.getArgument(0), call.getArgument(1)));
                when(context.listeners().register(any())).thenAnswer(call -> {
                    Listener listener = call.getArgument(0);
                    server.getPluginManager().registerEvents(listener, plugin);
                    return (Registration) () -> HandlerList.unregisterAll(listener);
                });
                var worldModule = new WorldModule(); worldModule.onLoad(context); worldModule.onEnable();
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")));
                     var deployments = new ContentDeploymentRuntime(new OwnedContentDeploymentFactory(
                         new BukkitContentRecipePlatform(items), StatefulContentFixture.inertMechanics()), runtime::replaceContent)) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "logic", "gameplay", "world")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")), JsonParser.parseString(Files.readString(
                            Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick(); Thread.sleep(1);
                    }
                    assertTrue(activation.isDone()); activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(raw -> entries.put(raw.getAsJsonObject().get("id").getAsString(), raw.getAsJsonObject())));
                    for (var graph : programs.values()) graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var registry = modules.runtimeMaterializers();
                    runtime.bindProgramHost(modules.findCapability(FlowInvocationContract.CAPABILITY).orElseThrow(), main);
                    registry.register("content", new ContentRuntimeMaterializer(main, deployments, ContentRuntimeFixture::resolveTag, runtime::afterPublication, () -> {}));
                    var snapshot = ItemPublicationFixture.snapshot(coordinator, programs, "item-recursion", 0);
                    registry.requireSupportFor(snapshot);
                    var prepared = new ArrayList<PreparedRuntimeModule>();
                    for (var adapter : registry.activationAdapters()) prepared.add(adapter.prepare(snapshot));
                    for (var part : prepared) part.apply();
                    for (var part : prepared) part.publish();
                    RuntimePublicationGate.publish(() -> { for (var part : prepared) part.finalizePublication(); });
                    for (var part : prepared) part.afterPublish();
                    var stage = new Stage(server, plugin, world, active, tick, diagnostics);
                    runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, stage.hits::add);
                    runtime.subscribe(ItemEventsContract.Kind.KILL, ITEM, stage.kills::add);
                    server.getPluginManager().registerEvents(new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityDamageByEntityEvent event) { stage.events.add(event); }
                    }, plugin);
                    scenario.run(stage);
                } finally { worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }
}
