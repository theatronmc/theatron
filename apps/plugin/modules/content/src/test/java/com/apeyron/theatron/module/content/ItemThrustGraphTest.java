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
import com.apeyron.theatron.api.content.ItemInteractionFilter;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.content.ItemThrustContract;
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
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * The recommended charged-thrust programs through verified JARs, the real coordinator, Content's
 * charge, charges and cooldowns and World's strike. A right click charges; a left click, when the
 * cooldown is ready, releases the charge, spends one Item charge, sets the cooldown and thrusts. The
 * charge fills in 20 ticks, thrusts from half of that and lasts at most 60; the thrust deals 2 to 6
 * and pushes 0 to 1 with it. Casters stand at (0.5, 64, 0.5) looking along +Z, zombies on that line.
 */
final class ItemThrustGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String COOLDOWN = "theatron:thrust";
    private static final NamespacedKey CHARGES = NamespacedKey.fromString("theatron:item_charges");

    @Test void chargeSurvivesClosedPublishedCallButNotPublicationReplacement(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var caster = stage.caster(3);
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            stage.published.assertCallsClosed();
            stage.tick.addAndGet(20);
            stage.server.getScheduler().performTicks(5);
            assertEquals(1, stage.runtime.activeThrusts(), "Closed call does not cancel an in-progress charge");
            stage.published.republish();
            stage.click(caster, Action.LEFT_CLICK_AIR);
            assertEquals(0, stage.runtime.activeThrusts(), "The new publication cannot release the old publication’s charge");
            assertTrue(stage.events.isEmpty());
            assertTrue(stage.messages.isEmpty());
            assertEquals(3, stage.charges(caster));
            assertFalse(stage.cooling(caster));
        });
    }

    @Test void aFullChargePaysOnceAndThrustsAlongTheLineWithDamageAndKnockbackScaledByTheCharge(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var near = stage.zombie(3); var far = stage.zombie(5); var beyondCap = stage.zombie(6);
            var caster = stage.caster(3);
            var held = caster.getInventory().getItemInMainHand().clone();
            float walkSpeed = caster.getWalkSpeed();
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            // Holding costs nothing and writes nothing.
            assertEquals(3, stage.charges(caster)); assertFalse(stage.cooling(caster)); assertEquals(1, stage.runtime.activeThrusts());
            assertEquals(held, caster.getInventory().getItemInMainHand()); assertEquals(walkSpeed, caster.getWalkSpeed());
            assertTrue(stage.events.isEmpty());
            assertVelocity(new Vector(), caster.getVelocity());

            stage.tick.addAndGet(20);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            // One charge, the cooldown, full damage and knockback on the two nearest, one confirmed hit each, then the message.
            assertEquals(14, near.getHealth(), 1e-9); assertEquals(14, far.getHealth(), 1e-9); assertEquals(20, beyondCap.getHealth(), 1e-9);
            assertEquals(2, stage.charges(caster)); assertTrue(stage.cooling(caster)); assertEquals(0, stage.runtime.activeThrusts());
            assertEquals(List.of("thrust"), stage.messages);
            assertVelocity(new Vector(0, 0, 1), caster.getVelocity());
            assertEquals(List.of(near.getUniqueId(), far.getUniqueId()),
                stage.events.stream().map(event -> event.getEntity().getUniqueId()).toList(), "one attributed damage event per target");
            assertTrue(stage.events.stream().allMatch(event -> event.getDamager().getUniqueId().equals(caster.getUniqueId())));
            var frames = stage.frames.stream().map(Optional::orElseThrow).toList();
            assertTrue(frames.stream().allMatch(frame -> frame.depth() == 1 && frame.ability().equals(Optional.of("theatron:combat.thrust"))),
                frames.toString());
            assertEquals(1, frames.stream().map(AbilityCausation::chainId).distinct().count());
            for (var zombie : List.of(near, far)) assertVelocity(new Vector(0, 0.4, 1), zombie.getVelocity());
            assertVelocity(new Vector(), beyondCap.getVelocity());

            // Three quarters charged: 2 + (6 - 2) × 0.75 = 5 damage and 0.75 knockback.
            var second = stage.caster(3);
            stage.click(second, Action.RIGHT_CLICK_AIR);
            stage.tick.addAndGet(15);
            stage.click(second, Action.LEFT_CLICK_AIR);
            assertEquals(9, near.getHealth(), 1e-9); assertEquals(9, far.getHealth(), 1e-9);
            assertVelocity(new Vector(0, 0.4, 0.75), near.getVelocity());
            assertEquals(2, stage.charges(second)); assertEquals(List.of("thrust", "thrust"), stage.messages);
            assertVelocity(new Vector(0, 0, 0.75), second.getVelocity());
        });
    }

    @Test void aCancelledChargePaysNothing(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var target = stage.zombie(3);
            var caster = stage.caster(3);
            // Released below the minimum: the release cancels, so nothing after it runs or pays, and the charge is gone.
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            stage.tick.addAndGet(5);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            stage.assertUnpaid(caster, target);
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("combat.thrust-release-cancelled")), stage.diagnostics.toString());
            stage.tick.addAndGet(20);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            stage.assertUnpaid(caster, target);
            // Held past the longest hold.
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            stage.tick.addAndGet(61);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            stage.assertUnpaid(caster, target);
            // Changing slot mid-charge.
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            stage.server.getPluginManager().callEvent(new PlayerItemHeldEvent(caster, 0, 1));
            stage.tick.addAndGet(20);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            stage.assertUnpaid(caster, target);
            // A denied left click is never observed: nothing runs, and the charge survives it.
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            stage.tick.addAndGet(20);
            stage.click(caster, Action.LEFT_CLICK_AIR, false);
            stage.assertUnpaid(caster, target);
            assertEquals(1, stage.runtime.activeThrusts());
            stage.tick.addAndGet(1);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            assertEquals(14, target.getHealth(), 1e-9); assertEquals(2, stage.charges(caster)); assertEquals(List.of("thrust"), stage.messages);
        });
    }

    @Test void aWallHidesTheTargetAndAPaidThrustIsNotRefunded(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var target = stage.zombie(4);
            for (int x = -2; x <= 2; x++) for (int y = 64; y <= 66; y++) stage.world.getBlockAt(x, y, 2).setType(Material.STONE);
            var walled = stage.caster(3);
            stage.click(walled, Action.RIGHT_CLICK_AIR);
            stage.tick.addAndGet(20);
            stage.click(walled, Action.LEFT_CLICK_AIR);
            // The release paid for a thrust that found nobody in sight: nothing through the wall, nothing refunded.
            assertEquals(20, target.getHealth(), 1e-9); assertTrue(stage.events.isEmpty()); assertTrue(stage.messages.isEmpty());
            assertEquals(2, stage.charges(walled)); assertTrue(stage.cooling(walled));
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("combat.thrust-no-eligible-target")), stage.diagnostics.toString());
            for (int x = -2; x <= 2; x++) for (int y = 64; y <= 66; y++) stage.world.getBlockAt(x, y, 2).setType(Material.AIR);

            // Protection cancels the hit after payment: no health lost, no push, nothing refunded.
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) {
                    if (AbilityCausation.current().isPresent()) event.setCancelled(true);
                }
            };
            stage.server.getPluginManager().registerEvents(protection, stage.plugin);
            var caster = stage.caster(3);
            stage.click(caster, Action.RIGHT_CLICK_AIR);
            stage.tick.addAndGet(20);
            stage.click(caster, Action.LEFT_CLICK_AIR);
            HandlerList.unregisterAll(protection);
            assertEquals(20, target.getHealth(), 1e-9); assertVelocity(new Vector(), target.getVelocity());
            assertEquals(2, stage.charges(caster)); assertTrue(stage.cooling(caster));
            assertTrue(stage.events.getLast().isCancelled(), "the refused hit was raised and observed");
            assertTrue(stage.messages.isEmpty());
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("combat.thrust-cancelled")), stage.diagnostics.toString());
        });
    }

    private static void assertVelocity(Vector expected, Vector actual) {
        assertEquals(expected.getX(), actual.getX(), 1e-9, actual.toString());
        assertEquals(expected.getY(), actual.getY(), 1e-9, actual.toString());
        assertEquals(expected.getZ(), actual.getZ(), 1e-9, actual.toString());
    }

    private static JsonObject chargeGraph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","charge"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM,"button":"right"},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":ITEM,"bindingId":"charge"},"execution":[{"output":"out","node":"charge","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"charge","entryId":"theatron:combat.thrust-charge","configuration":{"item":ITEM,"chargeTicks":20,"minimumCharge":"0.5","maximumHold":60},"execution":[],"inputs":[{"context":"theatron:combat.details","node":"click","output":"details"}]}
            ]}
            """.replace("ITEM", item())).getAsJsonObject();
    }

    private static JsonObject thrustGraph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","use","gate","release","spend","cooldown","thrust","message"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM,"button":"left"},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":ITEM,"bindingId":"thrust"},"execution":[{"output":"out","node":"gate","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"ready","entryId":"theatron:item.cooldown-ready","configuration":{"item":ITEM,"name":"COOLDOWN"},"execution":[],"inputs":[]},
              {"id":"gate","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"release","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"ready","output":"result"}]},
              {"id":"release","entryId":"theatron:combat.thrust-release","configuration":{"item":ITEM},"execution":[{"output":"out","node":"spend","input":"in"}],"inputs":[{"context":"theatron:combat.details","node":"click","output":"details"}]},
              {"id":"spend","entryId":"theatron:item.spend-charges","configuration":{"item":ITEM,"amount":1},"execution":[{"output":"out","node":"cooldown","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"click","output":"details"}]},
              {"id":"cooldown","entryId":"theatron:item.set-cooldown","configuration":{"item":ITEM,"name":"COOLDOWN","ticks":40},"execution":[{"output":"out","node":"thrust","input":"in"}],"inputs":[]},
              {"id":"thrust","entryId":"theatron:combat.thrust","configuration":{"range":"8","radius":"0.5","maxTargets":2,"minimumDamage":"2","damage":"6","minimumKnockback":"0","knockback":"1","dashSpeed":"1"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[{"context":"theatron:combat.charge","node":"release","output":"charge"}]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"thrust"},"execution":[],"inputs":[]}
            ]}
            """.replace("ITEM", item()).replace("COOLDOWN", COOLDOWN)).getAsJsonObject();
    }

    private static String item() { return "{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}"; }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        PublishedItemPrograms published;
        final ServerMock server; final org.bukkit.plugin.Plugin plugin; final ItemConeGraphTest.ConeWorld world;
        final ActiveContentRuntime active; final ItemExtensionRuntime runtime; final AtomicInteger tick;
        final List<String> messages;
        final List<String> diagnostics;
        final List<EntityDamageByEntityEvent> events = new ArrayList<>();
        final List<Optional<AbilityCausation>> frames = new ArrayList<>();
        private PlayerMock current;
        Stage(ServerMock server, org.bukkit.plugin.Plugin plugin, ItemConeGraphTest.ConeWorld world, ActiveContentRuntime active,
              ItemExtensionRuntime runtime, AtomicInteger tick, List<String> messages, List<String> diagnostics) {
            this.server = server; this.plugin = plugin; this.world = world; this.active = active;
            this.runtime = runtime; this.tick = tick; this.messages = messages; this.diagnostics = diagnostics;
        }
        /** A fresh caster holding the Item with {@code charges}; the previous one leaves so it is never a target. */
        PlayerMock caster(int charges) {
            if (current != null) current.disconnect();
            current = server.addPlayer();
            current.teleport(new Location(world, 0.5, 64, 0.5, 0, 0));
            var stack = active.createItem(KEY, 1);
            var meta = stack.getItemMeta();
            meta.getPersistentDataContainer().set(CHARGES, PersistentDataType.INTEGER, charges);
            stack.setItemMeta(meta);
            current.getInventory().setItemInMainHand(stack);
            return current;
        }
        PaperDamage.Zombie zombie(double z) { return PaperDamage.zombie(server, new Location(world, 0.5, 64, z)); }
        void click(PlayerMock player, Action action) { click(player, action, true); }
        void click(PlayerMock player, Action action, boolean allowed) {
            var event = new PlayerInteractEvent(player, action, player.getInventory().getItemInMainHand(), null, BlockFace.SELF, EquipmentSlot.HAND);
            event.setUseItemInHand(allowed ? Event.Result.ALLOW : Event.Result.DENY);
            server.getPluginManager().callEvent(event);
            server.getScheduler().performTicks(10);
        }
        int charges(PlayerMock player) {
            return player.getInventory().getItemInMainHand().getItemMeta().getPersistentDataContainer().get(CHARGES, PersistentDataType.INTEGER);
        }
        boolean cooling(PlayerMock player) { return !runtime.cooldownReady(new ItemCooldownKey(player.getUniqueId(), ITEM, COOLDOWN)); }
        void assertUnpaid(PlayerMock caster, PaperDamage.Zombie target) {
            assertEquals(3, charges(caster)); assertFalse(cooling(caster));
            assertVelocity(new Vector(), caster.getVelocity());
            assertEquals(20, target.getHealth(), 1e-9); assertTrue(events.isEmpty()); assertTrue(messages.isEmpty());
        }
    }

    private static void run(Path directory, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = new ItemConeGraphTest.ConeWorld();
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
                List.of(new ContentPlan.InteractionBinding("charge", Optional.empty(), 0, false),
                    new ContentPlan.InteractionBinding("thrust", Optional.empty(), 0, false)));
            var active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), new ContentPlan(source.acquiredDeploymentId(),
                source.presentationInputHash(), Map.of(KEY, charged), Map.of(),
                List.of(new ItemInteractionProgram(KEY, "charge", "click", ItemEventsContract.Kind.INTERACT, new ItemInteractionFilter("main", "right", "any")),
                    new ItemInteractionProgram(KEY, "thrust", "click", ItemEventsContract.Kind.INTERACT, new ItemInteractionFilter("main", "left", "any")))));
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
                modules.provideCapability(ItemThrustContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemExplosiveContract.CAPABILITY, runtime);
                modules.provideCapability(com.apeyron.theatron.api.content.ItemComboContract.CAPABILITY, runtime);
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
                modules.provideCapability(PlayerHealingContract.CAPABILITY, request -> { throw new AssertionError("A thrust never heals"); });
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
                    var chargeGraph = chargeGraph(); var thrustGraph = thrustGraph();
                    for (var graph : List.of(chargeGraph, thrustGraph)) {
                        graph.getAsJsonArray("nodes").forEach(raw -> {
                            var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                            node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                        });
                    }
                    var published = new PublishedItemPrograms(host, runtime, Map.of("charge", chargeGraph, "thrust", thrustGraph));
                    var stage = new Stage(server, plugin, world, active, runtime, tick, messages, diagnostics);
                    stage.published = published;
                    server.getPluginManager().registerEvents(new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityDamageByEntityEvent event) {
                            stage.events.add(event); stage.frames.add(AbilityCausation.current());
                        }
                    }, plugin);
                    try { scenario.run(stage); published.assertCallsClosed(); } finally { published.close(); }
                } finally { worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }
}
