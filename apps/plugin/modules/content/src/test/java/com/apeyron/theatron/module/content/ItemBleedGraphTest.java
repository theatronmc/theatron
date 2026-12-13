package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ItemBleedContract;
import com.apeyron.theatron.api.content.ItemChargeContract;
import com.apeyron.theatron.api.content.ItemComboContract;
import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemExperienceContract;
import com.apeyron.theatron.api.content.ItemExplosiveContract;
import com.apeyron.theatron.api.content.ItemInteractionContract;
import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.content.ItemProjectileContract;
import com.apeyron.theatron.api.content.ItemReadContract;
import com.apeyron.theatron.api.content.ItemThrustContract;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.player.PlayerHealingContract;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract;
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
import java.util.UUID;
import java.util.function.BiConsumer;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent.DamageCause;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * A bleeding Item through verified JARs, the real coordinator, Content's bleeds and World's confirmed
 * damage. One HIT program bleeds the victim (chance 1, 2.5 every 20 ticks for 100 ticks); another only
 * sends a message, so each message is one run of an Item HIT program. Content's tick is the server's.
 */
final class ItemBleedGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);

    @Test void bleedTicksReachPaperListenersButNoItemHitProgram(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var attacker = stage.attacker(); var victim = stage.victim();
            stage.hit(attacker, victim);
            stage.server.getScheduler().performTicks(120);
            assertEquals(20 - 5 * 2.5, victim.getHealth(), 1e-9, "five ticks of World's confirmed damage");
            var events = stage.events(victim);
            assertEquals(6, events.size(), "an unrelated Paper listener sees the melee hit and every tick");
            assertTrue(events.stream().allMatch(event -> event.getDamager().getUniqueId().equals(attacker.getUniqueId())));
            assertEquals(1, java.util.Collections.frequency(stage.messages, "hit"), "the melee hit ran the Item's HIT program once; no tick did, the first included");
            assertEquals(1, java.util.Collections.frequency(stage.messages, "click"), "only the player's own swing is a left click; no tick is");
            assertEquals(2, stage.messages.size(), stage.messages.toString());
            assertEquals(1, stage.hits.size(), "a typed Item observer saw the melee hit only");
            assertTrue(stage.hits.getFirst().causation().isEmpty());
            assertTrue(stage.diagnostics.stream().noneMatch(message -> message.contains("failed")), stage.diagnostics.toString());
        });
    }

    @Test void aBleedOutlivesItsProgramAndEndsWithNoFurtherTickOnceItsExtensionIsRetired(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var attacker = stage.attacker(); var victim = stage.victim();
            stage.hit(attacker, victim);
            stage.server.getScheduler().performTicks(45);
            // The programs finished on the hit's first ticks; the bleed ticks on without them.
            assertEquals(2, stage.messages.size(), stage.messages.toString());
            assertEquals(15, victim.getHealth(), 1e-9, "two ticks after the program that started the bleed finished");
            // Another module the Extension pins goes away, so the host retires the generation that started the bleed.
            stage.healing.close();
            stage.server.getScheduler().performTicks(120);
            assertEquals(15, victim.getHealth(), 1e-9, "no tick once the Extension is retired");
            assertEquals(3, stage.events(victim).size());
            assertTrue(stage.diagnostics.stream().anyMatch(message -> message.contains("generation.module-lost")), stage.diagnostics.toString());
        });
    }

    @Test void completedPublishedBleedTicksUntilItsPublicationIsReplaced(@TempDir Path directory) throws Exception {
        run(directory, stage -> {
            var attacker = stage.attacker(); var victim = stage.victim();
            stage.hit(attacker, victim);
            stage.server.getScheduler().performTicks(5);
            stage.published.assertCallsClosed();
            stage.server.getScheduler().performTicks(20);
            assertEquals(17.5, victim.getHealth(), 1e-9);
            stage.published.retire();
            stage.server.getScheduler().performTicks(120);
            assertEquals(17.5, victim.getHealth(), 1e-9, "Publication replacement ends the completed call's bleed");
        });
    }

    private static JsonObject bleedGraph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["hit","bleed"],"nodes":[
              {"id":"hit","entryId":"theatron:item.hit","configuration":{"item":ITEM},"execution":[{"output":"out","node":"bleed","input":"in"}],"inputs":[]},
              {"id":"bleed","entryId":"theatron:combat.bleed","configuration":{"item":ITEM,"chance":"1","damage":"2.5","interval":20,"duration":100},"execution":[],"inputs":[{"context":"theatron:combat.victim","node":"hit","output":"actionTarget"}]}
            ]}
            """.replace("ITEM", item())).getAsJsonObject();
    }

    private static JsonObject countGraph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["hit","message"],"nodes":[
              {"id":"hit","entryId":"theatron:item.hit","configuration":{"item":ITEM},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"hit"},"execution":[],"inputs":[]}
            ]}
            """.replace("ITEM", item())).getAsJsonObject();
    }

    /** A left click with the Item: each message is one click the player's swing, or a generated hit, synthesised. */
    private static JsonObject clickGraph() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["click","message"],"nodes":[
              {"id":"click","entryId":"theatron:item.interact","configuration":{"item":ITEM,"button":"left"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"click"},"execution":[],"inputs":[]}
            ]}
            """.replace("ITEM", item())).getAsJsonObject();
    }

    private static String item() { return "{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}"; }

    private interface Scenario { void run(Stage stage) throws Exception; }

    private static final class Stage {
        PublishedItemPrograms published;
        final ServerMock server; final org.bukkit.World world; final ActiveContentRuntime active;
        final List<String> messages; final List<String> diagnostics;
        final List<EntityDamageByEntityEvent> events = new ArrayList<>();
        final List<ItemEventsContract.Occurrence> hits = new ArrayList<>();
        /** The healing capability combat pins; closing it retires the Extension generation. */
        Registration healing;
        Stage(ServerMock server, org.bukkit.World world, ActiveContentRuntime active, List<String> messages, List<String> diagnostics) {
            this.server = server; this.world = world; this.active = active; this.messages = messages; this.diagnostics = diagnostics;
        }
        PlayerMock attacker() {
            var attacker = server.addPlayer();
            attacker.getInventory().setItemInMainHand(active.createItem(KEY, 1));
            return attacker;
        }
        PaperDamage.Zombie victim() {
            var victim = PaperDamage.zombie(server, new Location(world, 1, 64, 1));
            victim.setHealth(20);
            return victim;
        }
        /** A native melee hit: Paper's event only, as the attacker's own swing would raise it. */
        void hit(PlayerMock attacker, org.bukkit.entity.LivingEntity victim) {
            server.getPluginManager().callEvent(new EntityDamageByEntityEvent(attacker, victim, DamageCause.ENTITY_ATTACK, 1));
        }
        List<EntityDamageByEntityEvent> events(org.bukkit.entity.Entity victim) {
            return events.stream().filter(event -> event.getEntity().getUniqueId().equals(victim.getUniqueId())).toList();
        }
    }

    private static void run(Path directory, Scenario scenario) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("bleeds");
            var plugin = MockBukkit.createMockPlugin();
            var diagnostics = new ArrayList<String>();
            plugin.getLogger().addHandler(new java.util.logging.Handler() {
                @Override public void publish(java.util.logging.LogRecord record) {
                    if (record.getMessage() != null && record.getMessage().startsWith("[Extensions]")) diagnostics.add(record.getMessage());
                }
                @Override public void flush() {}
                @Override public void close() {}
            });
            var active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), ContentRuntimeFixture.plan());
            try (var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> (int) server.getScheduler().getCurrentTick(),
                     error -> fail(error));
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
                modules.provideCapability(ItemBleedContract.CAPABILITY, runtime);
                modules.provideCapability(ItemComboContract.CAPABILITY, runtime);
                modules.provideCapability(ItemThrustContract.CAPABILITY, runtime);
                modules.provideCapability(ItemExplosiveContract.CAPABILITY, runtime);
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
                var healing = modules.provideCapability(PlayerHealingContract.CAPABILITY, request -> { throw new AssertionError("A bleed never heals"); });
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
                // ContentModule watches World's entity effects; here the runtime is bound to them directly.
                runtime.bindWorldEffects(modules.findCapability(WorldEntityEffectsContract.CAPABILITY).orElseThrow(), main);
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
                    var bleedGraph = bleedGraph(); var countGraph = countGraph(); var clickGraph = clickGraph();
                    for (var graph : List.of(bleedGraph, countGraph, clickGraph)) {
                        graph.getAsJsonArray("nodes").forEach(raw -> {
                            var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                            node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                        });
                    }
                    var published = new PublishedItemPrograms(host, runtime, java.util.Map.of("bleed", bleedGraph, "count", countGraph, "click", clickGraph));
                    var stage = new Stage(server, world, active, messages, diagnostics);
                    stage.published = published;
                    stage.healing = healing;
                    runtime.subscribe(ItemEventsContract.Kind.HIT, ITEM, stage.hits::add);
                    server.getPluginManager().registerEvents(new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void observe(EntityDamageByEntityEvent event) { stage.events.add(event); }
                    }, plugin);
                    try { scenario.run(stage); published.assertCallsClosed(); } finally { published.close(); }
                } finally { worldModule.onDisable(); }
            }
        } finally { MockBukkit.unmock(); }
    }
}
