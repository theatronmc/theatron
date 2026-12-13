package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.ItemChargeContract;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemCooldownKey;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemExperienceContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.player.PlayerHealingContract;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldModule;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import org.bukkit.Bukkit;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.BlockFace;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.util.RayTraceResult;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * The recommended cone program through verified JARs, the real coordinator, Content's charges and
 * cooldowns and World's strike: interact, admitted use, then only when the cone has a target and the
 * cooldown is ready, spend one charge, set the cooldown, strike and continue. Casters stand at
 * (0.5, 64, 0.5); zombies stand ahead of them along +Z.
 */
final class ItemConeGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String COOLDOWN = "theatron:cone";
    private static final NamespacedKey CHARGES = NamespacedKey.fromString("theatron:item_charges");

    @Test void aConeUsePaysOnceOnlyWhenItFindsATargetAndNeverThroughAWall(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var near = stage.zombie(4); var far = stage.zombie(7);

            // A cone with targets: one charge, the cooldown, one confirmed hit on each target, then the message.
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            assertEquals(18, near.getHealth(), 1e-9); assertEquals(18, far.getHealth(), 1e-9);
            assertEquals(2, stage.charges(caster)); assertTrue(stage.cooling(caster));
            assertEquals(List.of("struck"), stage.messages);
            assertEquals(List.of(near.getUniqueId(), far.getUniqueId()),
                stage.events.stream().map(event -> event.getEntity().getUniqueId()).toList(), "one damage event per target, nearest first");
            var frames = stage.frames.stream().map(Optional::orElseThrow).toList();
            assertTrue(frames.stream().allMatch(frame -> frame.depth() == 1 && frame.ability().equals(Optional.of("theatron:combat.filtered-cone"))), frames.toString());
            assertEquals(1, frames.stream().map(AbilityCausation::chainId).distinct().count());

            // While cooling down the gate refuses: nothing is spent, nothing is struck.
            stage.use(caster, true);
            assertEquals(18, near.getHealth(), 1e-9); assertEquals(2, stage.charges(caster));
            assertEquals(List.of("struck"), stage.messages); assertEquals(2, stage.events.size());

            // Turned away, nobody is in the cone: the use pays nothing.
            var away = stage.caster(3, 180);
            stage.use(away, true);
            assertEquals(3, stage.charges(away)); assertFalse(stage.cooling(away));
            // Facing them behind a wall, nobody is in sight: the use pays nothing either.
            for (int x = -2; x <= 2; x++) for (int y = 64; y <= 66; y++) stage.world.getBlockAt(x, y, 2).setType(Material.STONE);
            var walled = stage.caster(3, 0);
            stage.use(walled, true);
            assertEquals(3, stage.charges(walled)); assertFalse(stage.cooling(walled));
            for (int x = -2; x <= 2; x++) for (int y = 64; y <= 66; y++) stage.world.getBlockAt(x, y, 2).setType(Material.AIR);
            // A cancelled interaction is never observed, so nothing after it runs.
            var denied = stage.caster(3, 0);
            stage.use(denied, false);
            assertEquals(3, stage.charges(denied)); assertFalse(stage.cooling(denied));
            assertEquals(18, near.getHealth(), 1e-9); assertEquals(2, stage.events.size());
            assertEquals(List.of("struck"), stage.messages);
            assertTrue(stage.world.fluids == FluidCollisionMode.NEVER && stage.world.ignorePassable);
        });
    }

    @Test void anUnpaidUseStrikesNothingAndProtectedHitsAreNotRefunded(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var target = stage.zombie(4);
            // No charge left: the spend refuses, so neither the cooldown nor the strike runs.
            var empty = stage.caster(0, 0);
            stage.use(empty, true);
            assertEquals(20, target.getHealth(), 1e-9); assertFalse(stage.cooling(empty));
            assertTrue(stage.events.isEmpty()); assertTrue(stage.messages.isEmpty());
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("item.charges-insufficient")), stage.diagnostics.toString());

            // A protection provider cancels the ability's hits after the use has paid, like a projectile's denied
            // impact: the charge and cooldown stay spent, no health is lost and the program stops at the cone.
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) {
                    if (AbilityCausation.current().isPresent()) event.setCancelled(true);
                }
            };
            stage.server.getPluginManager().registerEvents(protection, stage.plugin);
            var caster = stage.caster(3, 0);
            stage.use(caster, true);
            HandlerList.unregisterAll(protection);
            assertEquals(20, target.getHealth(), 1e-9);
            assertEquals(2, stage.charges(caster)); assertTrue(stage.cooling(caster));
            assertTrue(stage.events.getLast().isCancelled(), "the refused hit was raised and observed");
            assertTrue(stage.messages.isEmpty());
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("combat.filtered-cone-cancelled")), stage.diagnostics.toString());
        });
    }

    @Test void aVanillaMeleeHitTriggersOneFendenteAndExcludesItsDirectTarget(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var direct = stage.zombie(4); var secondary = stage.zombie(6);
            var caster = stage.caster(3, 0);
            stage.tick.incrementAndGet();
            stage.server.getPluginManager().callEvent(new EntityDamageByEntityEvent(caster, direct,
                org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3));
            stage.server.getScheduler().performTicks(10);
            assertEquals(20, direct.getHealth(), 1e-9, "test event represents vanilla damage but does not apply it");
            assertEquals(18, secondary.getHealth(), 1e-9, "secondary target receives fendente damage");
            assertEquals(2, stage.charges(caster));
            assertEquals(2, stage.events.size(), "one vanilla event and one secondary ability hit");
            assertTrue(stage.frames.get(0).isEmpty());
            assertEquals(Optional.of("theatron:combat.filtered-cone"), stage.frames.get(1).orElseThrow().ability());
        });
    }

    private static JsonObject graph() {
        String item = "{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}";
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","gate","spend","cooldown","cone","message"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM,"hand":"main","button":"left","target":"any"},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":ITEM,"bindingId":"cone"},"execution":[{"output":"out","node":"gate","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"aimed","entryId":"theatron:combat.cone-targets","configuration":{"range":"8","angle":"60"},"execution":[],"inputs":[]},
              {"id":"ready","entryId":"theatron:item.cooldown-ready","configuration":{"item":ITEM,"name":"COOLDOWN"},"execution":[],"inputs":[]},
              {"id":"both","entryId":"theatron:logic.all","configuration":{},"execution":[],"inputs":[{"context":"theatron:logic.left","node":"aimed","output":"result"},{"context":"theatron:logic.right","node":"ready","output":"result"}]},
              {"id":"gate","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"spend","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"both","output":"result"}]},
              {"id":"spend","entryId":"theatron:item.spend-charges","configuration":{"item":ITEM,"amount":1},"execution":[{"output":"out","node":"cooldown","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"cooldown","entryId":"theatron:item.set-cooldown","configuration":{"item":ITEM,"name":"COOLDOWN","ticks":40},"execution":[{"output":"out","node":"cone","input":"in"}],"inputs":[]},
              {"id":"cone","entryId":"theatron:combat.filtered-cone","configuration":{"range":"8","angle":"60","maxTargets":4,"damage":"2"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:combat.excluded-target","node":"click","output":"actionTarget"}]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"struck"},"execution":[],"inputs":[]}
            ]}
            """.replace("ITEM", item).replace("COOLDOWN", COOLDOWN)).getAsJsonObject();
    }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        final ServerMock server; final org.bukkit.plugin.Plugin plugin; final ConeWorld world;
        final ActiveContentRuntime active; final ItemExtensionRuntime runtime; final AtomicInteger tick;
        final List<String> messages;
        final List<String> diagnostics;
        final List<EntityDamageByEntityEvent> events = new ArrayList<>();
        final List<Optional<AbilityCausation>> frames = new ArrayList<>();
        private PlayerMock current;
        Stage(ServerMock server, org.bukkit.plugin.Plugin plugin, ConeWorld world, ActiveContentRuntime active,
              ItemExtensionRuntime runtime, AtomicInteger tick, List<String> messages, List<String> diagnostics) {
            this.server = server; this.plugin = plugin; this.world = world; this.active = active;
            this.runtime = runtime; this.tick = tick; this.messages = messages; this.diagnostics = diagnostics;
        }
        /** A fresh caster holding the Item with {@code charges}; the previous one leaves so it is never a target. */
        PlayerMock caster(int charges, float yaw) {
            if (current != null) current.disconnect();
            current = server.addPlayer();
            current.teleport(new Location(world, 0.5, 64, 0.5, yaw, 0));
            var stack = active.createItem(KEY, 1);
            var meta = stack.getItemMeta();
            meta.getPersistentDataContainer().set(CHARGES, PersistentDataType.INTEGER, charges);
            stack.setItemMeta(meta);
            current.getInventory().setItemInMainHand(stack);
            return current;
        }
        PaperDamage.Zombie zombie(double z) { return PaperDamage.zombie(server, new Location(world, 0.5, 64, z)); }
        void use(PlayerMock player, boolean allowed) {
            tick.incrementAndGet();
            var event = new PlayerInteractEvent(player, Action.LEFT_CLICK_AIR, player.getInventory().getItemInMainHand(),
                null, BlockFace.SELF, EquipmentSlot.HAND);
            event.setUseItemInHand(allowed ? Event.Result.ALLOW : Event.Result.DENY);
            server.getPluginManager().callEvent(event);
            server.getScheduler().performTicks(10);
        }
        int charges(PlayerMock player) {
            return player.getInventory().getItemInMainHand().getItemMeta().getPersistentDataContainer().get(CHARGES, PersistentDataType.INTEGER);
        }
        boolean cooling(PlayerMock player) { return !runtime.cooldownReady(new ItemCooldownKey(player.getUniqueId(), ITEM, COOLDOWN)); }
    }

    private static void run(Path directory, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = new ConeWorld();
            server.addWorld(world);
            for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) world.loadChunk(x, z);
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
            var source = ContentRuntimeFixture.plan();
            var item = source.items().get(KEY);
            var charged = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
                List.of(new ContentPlan.ChargeCapability("theatron:charges", 3, ContentPlan.ChargeExhaustion.INERT)), item.persistentData(),
                List.of(new ContentPlan.InteractionBinding("cone", Optional.empty(), 0, false)));
            var active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), new ContentPlan(source.acquiredDeploymentId(),
                source.presentationInputHash(), Map.of(KEY, charged), Map.of(),
                List.of(new ItemInteractionProgram(KEY, "cone", "click", ItemEventsContract.Kind.INTERACT))));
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
                modules.provideCapability(com.apeyron.theatron.api.content.ItemBleedContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemThrustContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemExplosiveContract.CAPABILITY, runtime);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, runtime);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, runtime);
                var messages = new ArrayList<String>();
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { messages.add(message); }
                });
                modules.provideCapability(PlayerReadContract.CAPABILITY, new PlayerReadContract() {
                    @Override public boolean hasPermission(UUID actor, String permission) { throw new AssertionError("Unexpected permission query"); }
                    @Override public double health(UUID actor) { throw new AssertionError("Unexpected health query"); }
                    @Override public String name(UUID actor) { throw new AssertionError("Unexpected name query"); }
                });
                modules.provideCapability(PlayerEffectsContract.CAPABILITY, request -> { throw new AssertionError("Unexpected player mutation"); });
                modules.provideCapability(PlayerHealingContract.CAPABILITY, request -> { throw new AssertionError("A cone never heals"); });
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
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "player", "logic", "combat")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")), JsonParser.parseString(Files.readString(
                            Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick(); Thread.sleep(1);
                    }
                    assertTrue(activation.isDone(), "Verified artifact admission must complete");
                    var host = activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(raw -> entries.put(raw.getAsJsonObject().get("id").getAsString(), raw.getAsJsonObject())));
                    var graph = graph();
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var program = host.prepareGraph("item-cone", graph);
                    program.stage(); program.activate();
                    var stage = new Stage(server, plugin, world, active, runtime, tick, messages, diagnostics);
                    server.getPluginManager().registerEvents(new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityDamageByEntityEvent event) {
                            stage.events.add(event); stage.frames.add(AbilityCausation.current());
                        }
                    }, plugin);
                    try { scenario.run(stage); } finally { program.close(); }
                } finally { worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }

    /** Paper traces block collision shapes natively; MockBukkit does not. Sampled, for whole-block walls. */
    static final class ConeWorld extends WorldMock {
        FluidCollisionMode fluids;
        boolean ignorePassable;
        ConeWorld() { super(Material.GRASS_BLOCK, 3); setName("cone"); }
        @Override public RayTraceResult rayTraceBlocks(Location start, Vector direction, double maxDistance,
                                                       FluidCollisionMode fluidCollisionMode, boolean ignorePassableBlocks) {
            fluids = fluidCollisionMode; ignorePassable = ignorePassableBlocks;
            Vector step = direction.clone().normalize().multiply(0.05);
            Vector position = start.toVector();
            for (double travelled = 0; travelled <= maxDistance; travelled += 0.05, position.add(step)) {
                var block = getBlockAt(position.getBlockX(), position.getBlockY(), position.getBlockZ());
                if (block.getType().isSolid()) return new RayTraceResult(position.clone(), block, BlockFace.SELF);
            }
            return null;
        }
    }
}
