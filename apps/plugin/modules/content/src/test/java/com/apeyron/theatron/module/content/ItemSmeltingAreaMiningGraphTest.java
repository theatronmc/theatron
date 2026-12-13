package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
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
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Item;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Automatic smelting composed with area mining through real verified JARs, the real coordinator, real
 * Item admission, World's block-operation runtime and the standard mechanic handlers, so the published
 * capability is what activates the smelting listener. As in {@link ItemAreaMiningGraphTest}, World runs
 * with a permissive tool rule because MockBukkit cannot evaluate native ones. MockBukkit raises no drop
 * event, so a listener registered after publication plays Paper's drop phase for each uncancelled break:
 * one cobblestone per stone, in a {@link BlockDropItemEvent} whose entities stay only if it ends uncancelled.
 */
final class ItemSmeltingAreaMiningGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);

    @Test void everyBreakTheJobGeneratesIsSmeltedExactlyOnceAndARefusedOneDropsNothing(@TempDir Path directory) throws Exception {
        var server = MockBukkit.mock();
        try {
            var world = server.addSimpleWorld("mining");
            var plugin = MockBukkit.createMockPlugin();
            // Cobblestone cooks into stone and stone into smooth stone: a chained lookup would show.
            Bukkit.addRecipe(new FurnaceRecipe(new NamespacedKey("minecraft", "stone"), new ItemStack(Material.STONE), Material.COBBLESTONE, 0.1f, 200));
            Bukkit.addRecipe(new FurnaceRecipe(new NamespacedKey("minecraft", "smooth_stone"), new ItemStack(Material.SMOOTH_STONE), Material.STONE, 0.1f, 200));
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
            var main = new MainThread() {
                @Override public void execute(Runnable task) { task.run(); }
                @Override public Registration later(long delay, Runnable task) {
                    var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
                }
                @Override public Registration repeating(long delay, long period, Runnable task) {
                    var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
                }
            };
            var mechanics = new ContentMechanicRegistry(ContentMechanicRegistry.standardHandlers(new BukkitContentMechanicPlatform(
                listener -> { server.getPluginManager().registerEvents(listener, plugin); return () -> HandlerList.unregisterAll(listener); },
                items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), main)));
            var blocks = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread,
                System::nanoTime, (block, tool) -> true, report -> {});
            try (var runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                server.getPluginManager().registerEvents(runtime, plugin);
                server.getPluginManager().registerEvents(blocks, plugin);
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
                modules.provideCapability(WorldBlockOperationsContract.CAPABILITY, blocks);
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { return () -> {}; }
                    @Override public void message(UUID actor, String message) { fail("No message action expected"); }
                });
                try (var coordinator = new ExtensionCoordinator(plugin, modules,
                         System.getProperty("theatron.target"), Integer.parseInt(System.getProperty("theatron.javaRelease")));
                     var deployments = new ContentDeploymentRuntime(new OwnedContentDeploymentFactory(
                         new BukkitContentRecipePlatform(items), mechanics), runtime::replaceContent)) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "farming")) artifacts.add(new ArtifactRequest(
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
                    var graph = program();
                    graph.getAsJsonArray("nodes").forEach(raw -> {
                        var node = raw.getAsJsonObject(); node.addProperty("revision", 1);
                        node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
                    });
                    var registry = modules.runtimeMaterializers();
                    runtime.bindProgramHost(modules.findCapability(FlowInvocationContract.CAPABILITY).orElseThrow(), main);
                    registry.register("content", new ContentRuntimeMaterializer(main, deployments, ContentRuntimeFixture::resolveTag, runtime::afterPublication, () -> {}));
                    var smelting = JsonParser.parseString("[{\"id\":\"theatron:smelting\",\"version\":1,\"config\":{}}]").getAsJsonArray();
                    var snapshot = ItemPublicationFixture.snapshot(coordinator, Map.of("mine", graph), "item-smelting", 0, smelting);
                    registry.requireSupportFor(snapshot);
                    var prepared = new ArrayList<PreparedRuntimeModule>();
                    for (var adapter : registry.activationAdapters()) prepared.add(adapter.prepare(snapshot));
                    for (var part : prepared) part.apply();
                    for (var part : prepared) part.publish();
                    RuntimePublicationGate.publish(() -> { for (var part : prepared) part.finalizePublication(); });
                    for (var part : prepared) part.afterPublish();

                    var breaks = new ArrayList<ItemEventsContract.Occurrence>();
                    runtime.subscribe(ItemEventsContract.Kind.BREAK, ITEM, breaks::add);
                    // Final drops per broken position, as Paper would leave them in the world.
                    var drops = new HashMap<List<Integer>, List<ItemStack>>();
                    Listener protection = new Listener() {
                        @EventHandler(priority = EventPriority.HIGHEST) public void deny(BlockBreakEvent event) {
                            var block = event.getBlock();
                            if (block.getX() == 9 && block.getZ() == 9) event.setCancelled(true);
                        }
                    };
                    Listener paperDrops = new Listener() {
                        @EventHandler(priority = EventPriority.MONITOR) public void drop(BlockBreakEvent event) {
                            if (event.isCancelled() || !event.isDropItems()) return;
                            var block = event.getBlock();
                            var state = block.getState();
                            var centre = block.getLocation().add(0.5, 0.5, 0.5);
                            var spawned = List.of(world.dropItem(centre, new ItemStack(Material.COBBLESTONE)));
                            var listed = new ArrayList<>(spawned);
                            var dropEvent = new BlockDropItemEvent(block, state, event.getPlayer(), listed);
                            server.getPluginManager().callEvent(dropEvent);
                            for (Item item : spawned) if (dropEvent.isCancelled() || !listed.contains(item)) item.remove();
                            drops.merge(List.of(block.getX(), block.getY(), block.getZ()),
                                listed.stream().map(Item::getItemStack).toList(), (left, right) -> {
                                    var both = new ArrayList<>(left); both.addAll(right); return both;
                                });
                        }
                    };
                    // Registered after publication, so the smelting listener has taken the tool before drops arrive.
                    server.getPluginManager().registerEvents(protection, plugin);
                    server.getPluginManager().registerEvents(paperDrops, plugin);
                    try {
                        world.loadChunk(0, 0, true);
                        for (int x = 7; x <= 9; x++) for (int z = 7; z <= 9; z++) world.getBlockAt(x, 64, z).setType(Material.STONE);
                        var miner = server.addPlayer();
                        miner.teleport(new Location(world, 8.5, 66, 8.5, 0, 90));
                        miner.getInventory().setItemInMainHand(active.createItem(KEY, 1));
                        tick.incrementAndGet();
                        assertTrue(miner.breakBlock(world.getBlockAt(8, 64, 8)));
                        server.getScheduler().performTicks(60);

                        assertEquals(Material.STONE, world.getBlockAt(9, 64, 9).getType(), "protection refused one cell");
                        assertEquals(8, drops.size(), "the native break and the seven generated ones it allowed: " + drops.keySet());
                        for (var entry : drops.entrySet()) {
                            assertEquals(1, entry.getValue().size(), entry.getKey() + " dropped once");
                            assertEquals(new ItemStack(Material.STONE), entry.getValue().get(0), entry.getKey() + " smelted once, never twice");
                        }
                        var inWorld = world.getEntitiesByClass(Item.class).stream().filter(Entity::isValid).map(Item::getItemStack).toList();
                        assertEquals(Collections.nCopies(8, new ItemStack(Material.STONE)), inWorld);
                        assertEquals(1, breaks.stream().filter(occurrence -> occurrence.causation().isEmpty()).count());
                        assertEquals(7, breaks.stream().filter(occurrence -> occurrence.causation().isPresent()).count(),
                            "the generated breaks whose drops were smelted: " + diagnostics);
                    } finally {
                        HandlerList.unregisterAll(protection);
                        HandlerList.unregisterAll(paperDrops);
                    }
                }
            } finally { blocks.close(); }
        } finally { MockBukkit.unmock(); }
    }

    /** BREAK root, admission, then area mining of radius 1 around the broken block. */
    private static JsonObject program() {
        return JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["break","use","mine"],"nodes":[
              {"id":"break","entryId":"theatron:item.break","configuration":{"item":{"kind":"theatron:item","key":"%1$s"}},"execution":[{"output":"out","node":"use","input":"in"}],"inputs":[]},
              {"id":"use","entryId":"theatron:item.use","configuration":{"item":{"kind":"theatron:item","key":"%1$s"},"bindingId":"mine"},"execution":[{"output":"out","node":"mine","input":"in"}],"inputs":[{"context":"theatron:item.details","node":"break","output":"details"}]},
              {"id":"mine","entryId":"theatron:farming.area-mining","configuration":{"radius":1},"execution":[],"inputs":[{"context":"theatron:farming.details","node":"break","output":"details"}]}
            ]}""".formatted(KEY)).getAsJsonObject();
    }
}
