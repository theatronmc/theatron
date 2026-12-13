package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.CommandRegistry;
import com.apeyron.theatron.api.FrameRegistry;
import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.ModuleRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerRegistry;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.flow.FlowModule;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.runtime.PreparedRuntimeModule;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.entity.Zombie;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent.DamageCause;
import org.bukkit.event.entity.EntityDamageEvent.DamageModifier;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Native HIT, Item admission and the real Flow healing provider through published verified JARs.
 * The published continuation is a reference-free Player message: a Story variable would need the
 * Story module's frozen resource identity, so the Story write composition is proven by the
 * verified-host FirstPartyCombatTest instead.
 */
final class ItemLifeleechGraphTest {
    private static final String KEY = "theatron:lightning_sword";

    @Test void hitHandlerIsMonitorAndDeclaresIgnoreCancelled() throws Exception {
        // MockBukkit never honours ignoreCancelled, so the declaration itself is the Paper-facing evidence.
        var handler = ItemExtensionRuntime.class.getMethod("onHit", EntityDamageByEntityEvent.class).getAnnotation(EventHandler.class);
        assertEquals(EventPriority.MONITOR, handler.priority());
        assertTrue(handler.ignoreCancelled());
    }

    @Test void lifeleechHealsOnlyFromConfirmedHitsAndOnlyAppliedHealsContinue(@TempDir Path directory) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("lifeleech");
            var plugin = MockBukkit.createMockPlugin();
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
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemChargeContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemExperienceContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemBleedContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemThrustContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemExplosiveContract.CAPABILITY, runtime);
                var regions = mock(RuntimeRegionRuntime.class);
                when(regions.onMembership(any())).thenReturn(() -> {});
                modules.provideCapability(RuntimeRegionRuntime.CAPABILITY, regions);
                var main = new MainThread() {
                    @Override public void execute(Runnable task) { task.run(); }
                    @Override public Registration later(long delay, Runnable task) {
                        var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
                    }
                    @Override public Registration repeating(long delay, long period, Runnable task) {
                        var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
                    }
                };
                // The real Flow module provides Player healing and messages through the same kernel registry.
                var flow = new FlowModule();
                flow.onLoad(flowContext(server, directory, modules)); flow.onEnable();
                var worldModule = worldModule(server, plugin, directory, modules, main);
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")));
                     var deployments = new ContentDeploymentRuntime(new OwnedContentDeploymentFactory(
                         new BukkitContentRecipePlatform(items), StatefulContentFixture.inertMechanics()), runtime::replaceContent)) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "combat", "player")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")), JsonParser.parseString(Files.readString(
                            Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick(); Thread.sleep(1);
                    }
                    assertTrue(activation.isDone()); activation.join();
                    var graph = graph();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(raw -> entries.put(raw.getAsJsonObject().get("id").getAsString(), raw.getAsJsonObject())));
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var registry = modules.runtimeMaterializers();
                    runtime.bindProgramHost(modules.findCapability(FlowInvocationContract.CAPABILITY).orElseThrow(), main);
                    registry.register("content", new ContentRuntimeMaterializer(main, deployments, ContentRuntimeFixture::resolveTag, runtime::afterPublication, () -> {}));
                    var snapshot = ItemPublicationFixture.snapshot(coordinator, graph, "item-lifeleech", false, "Leeched", 0);
                    registry.requireSupportFor(snapshot);
                    var prepared = new ArrayList<PreparedRuntimeModule>();
                    for (var adapter : registry.activationAdapters()) prepared.add(adapter.prepare(snapshot));
                    for (var part : prepared) part.apply();
                    for (var part : prepared) part.publish();
                    RuntimePublicationGate.publish(() -> { for (var part : prepared) part.finalizePublication(); });
                    for (var part : prepared) part.afterPublish();

                    int applied = 0;
                    for (String scenario : List.of("amount-above-damage", "damage-above-amount", "amount-above-missing", "full-health",
                        "zero-damage", "cancelled", "shield-blocked", "armour-reduced", "invulnerable", "dead-target", "killing-blow", "sweep")) {
                        var attacker = server.addPlayer();
                        attacker.getInventory().setItemInMainHand(active.createItem(KEY, 1));
                        double start = switch (scenario) { case "amount-above-missing" -> 18; case "full-health" -> 20; default -> 10; };
                        attacker.setHealth(start);
                        var victim = world.spawn(new Location(world, 1, 64, 1), Zombie.class);
                        if (scenario.equals("killing-blow")) victim.setHealth(2);
                        if (scenario.equals("dead-target")) victim.setHealth(0);
                        if (scenario.equals("invulnerable")) victim.setInvulnerable(true);
                        double victimBefore = victim.getHealth();
                        tick.incrementAndGet();
                        var hits = new ArrayList<EntityDamageByEntityEvent>();
                        switch (scenario) {
                            case "amount-above-damage" -> hits.add(hit(attacker, victim, 2.5));
                            case "zero-damage" -> hits.add(hit(attacker, victim, 0));
                            // Paper delivers damage to an invulnerable entity pre-cancelled.
                            case "cancelled", "invulnerable" -> { var hit = hit(attacker, victim, 7); hit.setCancelled(true); hits.add(hit); }
                            case "shield-blocked" -> hits.add(modified(attacker, victim, Map.of(DamageModifier.BASE, 6.0, DamageModifier.BLOCKING, -6.0)));
                            case "armour-reduced" -> hits.add(modified(attacker, victim, Map.of(DamageModifier.BASE, 8.0, DamageModifier.ARMOR, -5.0)));
                            case "sweep" -> {
                                hits.add(hit(attacker, victim, 3));
                                for (int index = 0; index < 2; index++) hits.add(new EntityDamageByEntityEvent(attacker,
                                    world.spawn(new Location(world, 2 + index, 64, 1), Zombie.class), DamageCause.ENTITY_SWEEP_ATTACK, 1));
                            }
                            default -> hits.add(hit(attacker, victim, 7));
                        }
                        hits.forEach(server.getPluginManager()::callEvent);
                        server.getScheduler().performTicks(10);
                        double expected = switch (scenario) {
                            case "amount-above-damage" -> 12.5;
                            case "damage-above-amount" -> 14;
                            case "amount-above-missing", "full-health" -> 20;
                            case "armour-reduced", "sweep" -> 13;
                            case "killing-blow" -> 12;
                            default -> 10;
                        };
                        assertEquals(expected, attacker.getHealth(), 1e-12, scenario);
                        // Only an applied heal continues the program to its message.
                        assertEquals(expected > start ? List.of("Leeched") : List.of(), messages(attacker), scenario);
                        if (expected > start) applied++;
                        // Lifeleech never subtracts victim health; only the (unapplied) damage event would.
                        assertEquals(victimBefore, victim.getHealth(), scenario);
                    }
                    assertEquals(6, applied);
                } finally { flow.onDisable(); worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }

    private static List<String> messages(PlayerMock player) {
        var received = new ArrayList<String>();
        for (String message = player.nextMessage(); message != null; message = player.nextMessage()) received.add(message);
        return received;
    }

    private static EntityDamageByEntityEvent hit(Player attacker, LivingEntity victim, double damage) {
        return new EntityDamageByEntityEvent(attacker, victim, DamageCause.ENTITY_ATTACK, damage);
    }

    @SuppressWarnings({"deprecation", "removal"})
    private static EntityDamageByEntityEvent modified(Player attacker, LivingEntity victim, Map<DamageModifier, Double> values) {
        var functions = new EnumMap<DamageModifier, com.google.common.base.Function<? super Double, Double>>(DamageModifier.class);
        for (var modifier : values.keySet()) functions.put(modifier, com.google.common.base.Functions.constant(-0.0));
        return new EntityDamageByEntityEvent(attacker, victim, DamageCause.ENTITY_ATTACK, new EnumMap<>(values), functions);
    }

    private static JsonObject graph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","leech","message"],"nodes":[
              {"id":"click","entryId":"theatron:item.hit","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"}},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"theatron:lightning_sword"},"bindingId":"use"},"execution":[{"output":"out","node":"leech","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"leech","entryId":"theatron:combat.lifeleech","configuration":{"amount":"4"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:combat.damage","node":"click","output":"damage"}]},
              {"id":"message","entryId":"theatron:player.message","configuration":{},"execution":[],"inputs":[]}
            ]}
            """).getAsJsonObject();
    }

    /** Combat also pins World's strike contracts; the real World module provides them through the same registry. */
    private static com.apeyron.theatron.module.world.WorldModule worldModule(ServerMock server, org.bukkit.plugin.Plugin plugin,
                                                                             Path root, ModuleManager modules, MainThread main) throws Exception {
        var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
        when(context.dataFolder()).thenReturn(Files.createDirectories(root.resolve("world")).toFile());
        when(context.logger()).thenReturn(Logger.getLogger("lifeleech-world"));
        when(context.mainThread()).thenReturn(main);
        when(context.capabilities().provide(any(), any())).thenAnswer(call ->
            modules.provideCapability(call.getArgument(0), call.getArgument(1)));
        when(context.listeners().register(any())).thenAnswer(call -> {
            org.bukkit.event.Listener listener = call.getArgument(0);
            server.getPluginManager().registerEvents(listener, plugin);
            return (Registration) () -> HandlerList.unregisterAll(listener);
        });
        var module = new com.apeyron.theatron.module.world.WorldModule();
        module.onLoad(context); module.onEnable();
        return module;
    }

    private static ModuleContext flowContext(ServerMock server, Path root, ModuleManager modules) throws Exception {
        var directory = Files.createDirectories(root.resolve("flow")).toFile();
        MainThread main = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long ticks, Runnable task) { return () -> {}; }
            @Override public Registration repeating(long delay, long period, Runnable task) { return () -> {}; }
        };
        CapabilityRegistry capabilities = new CapabilityRegistry() {
            @Override public <T> Registration provide(Capability<T> key, T value) { return modules.provideCapability(key, value); }
            @Override public <T> Optional<T> find(Capability<T> key) { return modules.findCapability(key); }
            @Override public <T> Registration watch(Capability<T> key, Consumer<T> available, Runnable unavailable) {
                return modules.watchCapability(key, available, unavailable);
            }
            @Override public Set<String> availableIds() { return modules.providedCapabilities(); }
        };
        return (ModuleContext) Proxy.newProxyInstance(ItemLifeleechGraphTest.class.getClassLoader(),
            new Class<?>[]{ModuleContext.class}, (proxy, method, args) -> switch (method.getName()) {
                case "moduleId" -> "flow";
                case "dataFolder" -> directory;
                case "logger" -> Logger.getLogger("lifeleech-flow");
                case "capabilities" -> capabilities;
                case "modules" -> new ModuleRegistry() {
                    @Override public boolean isEnabled(String moduleId) { return false; }
                    @Override public Optional<String> version(String moduleId) { return Optional.empty(); }
                    @Override public Set<String> enabledIds() { return Set.of(); }
                };
                case "mainThread" -> main;
                case "async", "durableAsync" -> (AsyncExecutor) Runnable::run;
                case "listeners" -> (ListenerRegistry) listener -> {
                    server.getPluginManager().registerEvents(listener, MockBukkit.createMockPlugin());
                    return () -> HandlerList.unregisterAll(listener);
                };
                case "runtimeMaterializers" -> (RuntimeMaterializerRegistry) value -> () -> {};
                case "commands" -> new CommandRegistry() {
                    @Override public Registration contribute(com.mojang.brigadier.builder.LiteralArgumentBuilder<
                        io.papermc.paper.command.brigadier.CommandSourceStack> node) {
                        return () -> {};
                    }
                    @Override public boolean availableImmediately() { return true; }
                };
                case "frames" -> (FrameRegistry) (type, handler) -> () -> {};
                case "send" -> null;
                default -> throw new AssertionError("Unexpected module boundary: " + method.getName());
            });
    }
}
