package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Sprint 134 Ticket 05 end to end: the verified Item package's {@code theatron:item.block-interact} roots a Flow graph on a
 * real click on a placed custom block, filtered by Item and binding, through Content's {@code theatron:custom-block-events}
 * bound by the real coordinator. Protection-denied clicks, closed programs and a plan without the Item deliver nothing.
 */
final class ItemCustomBlockInteractionGraphTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final Logger LOGGER = Logger.getLogger("item-custom-block-graph-test");

    @TempDir Path root;

    @Test void aVerifiedGraphRootsOnACustomBlockInteractionFilteredByItemAndBindingAndStopsWithItsProgram() throws Exception {
        ServerMock server = MockBukkit.mock();
        try {
            var plugin = MockBukkit.createMockPlugin();
            WorldMock world = server.addSimpleWorld("blocks");
            world.loadChunk(0, 0);
            var active = new ActiveContentRuntime(StatefulContentFixture.items(), ContentBlockEventsTest.plan(ContentBlockEventsTest.BELL));
            MainThread main = new MainThread() {
                @Override public void execute(Runnable task) { Bukkit.getScheduler().runTask(plugin, task); }
                @Override public Registration later(long delayTicks, Runnable task) {
                    var scheduled = Bukkit.getScheduler().runTaskLater(plugin, task, delayTicks);
                    return scheduled::cancel;
                }
                @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                    var scheduled = Bukkit.getScheduler().runTaskTimer(plugin, task, delayTicks, periodTicks);
                    return scheduled::cancel;
                }
            };
            // Disk work runs where it is queued; its results still reach the server thread on a later tick.
            var journal = new FileContentBlockJournal(root, Runnable::run, LOGGER, () -> {});
            var blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            var listener = new BukkitContentBlockListener(blocks);
            server.getPluginManager().registerEvents(listener, plugin);
            blocks.start();
            server.getScheduler().performTicks(2);
            try (var items = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, Bukkit::getCurrentTick, failure -> fail(failure));
                 var modules = new ModuleManager(plugin, ignored -> {})) {
                List<String> messages = new ArrayList<>();
                modules.provideCapability(ItemReadContract.CAPABILITY, items);
                modules.provideCapability(ItemEventsContract.CAPABILITY, items);
                modules.provideCapability(ItemInteractionContract.CAPABILITY, items);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, items);
                modules.provideCapability(ItemChargeContract.CAPABILITY, items);
                modules.provideCapability(ItemExperienceContract.CAPABILITY, items);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, items);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, items);
                modules.provideCapability(CustomBlockEventsContract.CAPABILITY, blocks.events());
                modules.provideCapability(FurnitureEventsContract.CAPABILITY, StatefulContentFixture.unusedFurnitureEvents());
                modules.provideCapability(CustomBlockReadContract.CAPABILITY, blocks.events());
                modules.provideCapability(PlayerReadContract.CAPABILITY, new PlayerReadContract() {
                    @Override public boolean hasPermission(UUID actor, String permission) { throw new AssertionError("Unexpected permission query"); }
                    @Override public double health(UUID actor) { throw new AssertionError("Unexpected health query"); }
                    @Override public String name(UUID actor) { throw new AssertionError("Unexpected name query"); }
                });
                modules.provideCapability(PlayerEffectsContract.CAPABILITY, request -> { throw new AssertionError("Unexpected Player effect"); });
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { throw new AssertionError("Graph must observe the block, not joins"); }
                    @Override public void message(UUID actor, String message) { messages.add(message); }
                });
                try (var coordinator = new ExtensionCoordinator(plugin, modules, System.getProperty("theatron.target"),
                    Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "player")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")),
                        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
                    while (!activation.isDone() && System.nanoTime() < deadline) {
                        server.getScheduler().performOneTick();
                        Thread.sleep(1);
                    }
                    assertTrue(activation.isDone(), "Verified artifact admission must complete");
                    var host = activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(entry -> entries.put(entry.getAsJsonObject().get("id").getAsString(), entry.getAsJsonObject())));
                    var ring = host.prepareGraph("ring", graph(entries, KEY, "ring", "rang"));
                    var knock = host.prepareGraph("knock", graph(entries, KEY, "knock", "knocked"));
                    var foreign = host.prepareGraph("foreign", graph(entries, "theatron:other_bell", "ring", "foreign"));
                    for (var program : List.of(ring, knock, foreign)) { program.stage(); program.activate(); }
                    assertEquals(3, blocks.events().subscriptions());

                    // A player places the bell; nothing is observed by the interaction graphs.
                    Block support = world.getBlockAt(2, 63, 2);
                    support.setType(Material.STONE);
                    PlayerMock builder = player(server, world, active.createItem(KEY, 2));
                    server.getPluginManager().callEvent(new PlayerInteractEvent(builder, Action.RIGHT_CLICK_BLOCK,
                        builder.getInventory().getItemInMainHand(), support, BlockFace.UP, EquipmentSlot.HAND));
                    server.getScheduler().performTicks(5);
                    Block bell = world.getBlockAt(2, 64, 2);
                    assertEquals(Material.STONE, bell.getType());
                    assertTrue(blocks.events().at(ContentBlockRuntime.position(bell)).isPresent());
                    assertTrue(messages.isEmpty());

                    PlayerMock visitor = player(server, world, null);
                    click(server, visitor, Action.RIGHT_CLICK_BLOCK, bell);
                    assertEquals(List.of("rang"), messages);
                    click(server, visitor, Action.LEFT_CLICK_BLOCK, bell);
                    assertEquals(List.of("rang", "knocked"), messages);

                    // Protection denies the click: no graph starts.
                    Listener protection = new Listener() {
                        @EventHandler(priority = EventPriority.HIGH) public void deny(PlayerInteractEvent event) { event.setCancelled(true); }
                    };
                    server.getPluginManager().registerEvents(protection, plugin);
                    click(server, visitor, Action.RIGHT_CLICK_BLOCK, bell);
                    click(server, visitor, Action.LEFT_CLICK_BLOCK, bell);
                    HandlerList.unregisterAll(protection);
                    assertEquals(List.of("rang", "knocked"), messages);

                    // A closed program's subscription is gone with it; the other graph still runs.
                    ring.close();
                    assertEquals(2, blocks.events().subscriptions());
                    click(server, visitor, Action.RIGHT_CLICK_BLOCK, bell);
                    click(server, visitor, Action.LEFT_CLICK_BLOCK, bell);
                    assertEquals(List.of("rang", "knocked", "knocked"), messages);

                    // A publication that no longer places the Item: nothing is delivered.
                    active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
                    click(server, visitor, Action.LEFT_CLICK_BLOCK, bell);
                    assertEquals(List.of("rang", "knocked", "knocked"), messages);

                    knock.close();
                    foreign.close();
                    assertEquals(0, blocks.events().subscriptions(), "every graph's subscription closed with its program");
                }
            } finally {
                HandlerList.unregisterAll(listener);
                blocks.close();
                journal.retire();
            }
        } finally {
            MockBukkit.unmock();
        }
    }

    private static JsonObject graph(java.util.Map<String, JsonObject> entries, String item, String binding, String message) {
        var graph = JsonParser.parseString("""
            {"protocol":1,"scope":"player","executionOrder":["block","message"],"nodes":[
              {"id":"block","entryId":"theatron:item.block-interact","configuration":{"item":{"kind":"theatron:item","key":"%s"},"bindingId":"%s"},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"%s"},"execution":[],"inputs":[]}
            ]}
            """.formatted(item, binding, message)).getAsJsonObject();
        graph.getAsJsonArray("nodes").forEach(raw -> {
            var node = raw.getAsJsonObject();
            node.addProperty("revision", 1);
            node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
        });
        return graph;
    }

    private static PlayerMock player(ServerMock server, WorldMock world, org.bukkit.inventory.ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    /** One click in its own tick, then the ticks the graph needs to run. */
    private static void click(ServerMock server, PlayerMock player, Action action, Block block) {
        server.getScheduler().performOneTick();
        server.getPluginManager().callEvent(new PlayerInteractEvent(player, action, null, block, BlockFace.UP, EquipmentSlot.HAND));
        server.getScheduler().performTicks(5);
    }
}
