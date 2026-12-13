package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.*;
import com.apeyron.theatron.api.flow.FlowExtensionContract;
import com.apeyron.theatron.api.player.PlayerEffectsContract;
import com.apeyron.theatron.api.player.PlayerReadContract;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.api.story.StoryExternalContract;
import com.apeyron.theatron.api.story.StoryWriteContract;
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest;
import com.apeyron.theatron.extensions.standard.CanonicalJson;
import com.apeyron.theatron.module.quest.QuestObjectiveFixture;
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Entity;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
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
import java.util.function.BooleanSupplier;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

/**
 * The verified Item package's {@code theatron:item.furniture-interact} roots Flow graphs on a real click on a placed furniture
 * hitbox, through Content's {@code theatron:furniture-events} bound by the real coordinator, and composes with an existing Quest:
 * a graph writes the Quest objective's progress variable through the Story package, and Quest's own projection advances. One
 * click whatever hands Paper reports runs each program once; a protection-denied click, a closed program and a plan without the
 * Item run nothing.
 */
final class ItemFurnitureInteractionGraphTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String PROGRESS = "story:chair_uses";
    private static final Logger LOGGER = Logger.getLogger("item-furniture-graph-test");

    @TempDir Path root;

    @Test void aVerifiedGraphRootsOnAFurnitureInteractionOncePerClickAndAdvancesAnExistingQuest() throws Exception {
        ServerMock server = MockBukkit.mock();
        try {
            var plugin = MockBukkit.createMockPlugin();
            WorldMock world = server.addSimpleWorld("furniture");
            world.loadChunk(0, 0);
            ContentPlan plan = ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(ContentFurnitureProfileContractTest.CHAIR));
            var active = new ActiveContentRuntime(StatefulContentFixture.items(), plan);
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
            var blockJournal = new FileContentBlockJournal(root.resolve("blocks"), Runnable::run, LOGGER, () -> {});
            var blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            var furnitureJournal = new FileContentFurnitureJournal(root.resolve("furniture"), Runnable::run, LOGGER, () -> {});
            var furniture = new ContentFurnitureRuntime(active, StatefulContentFixture.items(), furnitureJournal, blocks, main, LOGGER);
            blocks.share(furniture);
            var blockListener = new BukkitContentBlockListener(blocks);
            var furnitureListener = new BukkitContentFurnitureListener(furniture);
            server.getPluginManager().registerEvents(blockListener, plugin);
            server.getPluginManager().registerEvents(furnitureListener, plugin);
            blocks.start();
            furniture.start();
            server.getScheduler().performTicks(3);
            try (var items = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, Bukkit::getCurrentTick, failure -> fail(failure));
                 var modules = new ModuleManager(plugin, ignored -> {});
                 var quest = new QuestObjectiveFixture(root.resolve("story.sqlite"), "story:furnished", PROGRESS, 2)) {
                List<String> messages = new ArrayList<>();
                modules.provideCapability(ItemReadContract.CAPABILITY, items);
                modules.provideCapability(ItemEventsContract.CAPABILITY, items);
                modules.provideCapability(ItemInteractionContract.CAPABILITY, items);
                modules.provideCapability(ItemCooldownContract.CAPABILITY, items);
                modules.provideCapability(ItemChargeContract.CAPABILITY, items);
                modules.provideCapability(ItemExperienceContract.CAPABILITY, items);
                modules.provideCapability(ItemProjectileContract.CAPABILITY, items);
                modules.provideCapability(ItemInventoryContract.CAPABILITY, items);
                modules.provideCapability(CustomBlockEventsContract.CAPABILITY, StatefulContentFixture.unusedCustomBlockEvents());
                modules.provideCapability(FurnitureEventsContract.CAPABILITY, furniture.events());
                modules.provideCapability(FurnitureReadContract.CAPABILITY, furniture.events());
                modules.provideCapability(FurnitureInteractionContract.CAPABILITY, furniture.interactions());
                modules.provideCapability(StoryExtensionContract.CAPABILITY, quest.reads());
                modules.provideCapability(StoryExternalContract.CAPABILITY, quest.external());
                modules.provideCapability(StoryWriteContract.CAPABILITY, quest.writes());
                modules.provideCapability(PlayerReadContract.CAPABILITY, new PlayerReadContract() {
                    @Override public boolean hasPermission(UUID actor, String permission) { throw new AssertionError("Unexpected permission query"); }
                    @Override public double health(UUID actor) { throw new AssertionError("Unexpected health query"); }
                    @Override public String name(UUID actor) { throw new AssertionError("Unexpected name query"); }
                });
                modules.provideCapability(PlayerEffectsContract.CAPABILITY, request -> { throw new AssertionError("Unexpected Player effect"); });
                modules.provideCapability(FlowExtensionContract.CAPABILITY, new FlowExtensionContract() {
                    @Override public Registration onJoin(BiConsumer<UUID, String> listener) { throw new AssertionError("Graph must observe furniture, not joins"); }
                    @Override public void message(UUID actor, String message) { messages.add(message); }
                });
                try (var coordinator = new ExtensionCoordinator(plugin, modules, System.getProperty("theatron.target"),
                    Integer.parseInt(System.getProperty("theatron.javaRelease")))) {
                    var artifacts = new ArrayList<ArtifactRequest>();
                    for (String name : List.of("item", "player", "story")) artifacts.add(new ArtifactRequest(
                        Path.of(System.getProperty("theatron." + name + "Jar")),
                        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron." + name + "Release")))).getAsJsonObject()));
                    var activation = coordinator.activate(1, artifacts);
                    await(server, activation::isDone);
                    assertTrue(activation.isDone(), "Verified artifact admission must complete");
                    var host = activation.join();
                    var entries = new HashMap<String, JsonObject>();
                    coordinator.publicationSnapshot().artifacts().forEach(artifact -> artifact.manifest().getAsJsonArray("entries")
                        .forEach(entry -> entries.put(entry.getAsJsonObject().get("id").getAsString(), entry.getAsJsonObject())));
                    var sit = host.prepareGraph("sit", message(entries, "{}", "sat"));
                    var standing = host.prepareGraph("standing", message(entries, "{\"sneaking\":\"standing\"}", "stood"));
                    var progress = host.prepareGraph("progress", progress(entries));
                    for (var program : List.of(sit, standing, progress)) { program.stage(); program.activate(); }
                    assertEquals(3, furniture.events().subscriptions());

                    // A player places the chair; no interaction graph starts.
                    PlayerMock builder = server.addPlayer();
                    builder.teleport(new Location(world, 8.5, 100, 8.5, 180, 0));
                    builder.getInventory().setItemInMainHand(active.createItem(KEY, 2));
                    world.getBlockAt(2, 63, 2).setType(Material.STONE);
                    server.getPluginManager().callEvent(new PlayerInteractEvent(builder, Action.RIGHT_CLICK_BLOCK,
                        builder.getInventory().getItemInMainHand(), world.getBlockAt(2, 63, 2), BlockFace.UP, EquipmentSlot.HAND));
                    await(server, () -> furniture.at(new com.apeyron.theatron.api.world.BlockPosition(world.getUID(), 2, 64, 2))
                        .filter(record -> furniture.usable(record.instanceId())).isPresent());
                    ContentFurnitureInstance chair = furniture.at(new com.apeyron.theatron.api.world.BlockPosition(world.getUID(), 2, 64, 2))
                        .orElseThrow();
                    Entity hitbox = world.getEntity(chair.entities().get(1));
                    server.getScheduler().performTicks(5);
                    assertTrue(messages.isEmpty());

                    PlayerMock visitor = server.addPlayer();
                    visitor.teleport(new Location(world, 2.5, 64, 4.5, 180, 0));
                    quest.playerAvailable(visitor.getUniqueId());
                    await(server, () -> quest.status(visitor.getUniqueId()) == QuestRuntime.Status.ACTIVE);
                    assertEquals(0, quest.objective(visitor.getUniqueId()).orElseThrow().current());

                    // One click, both hands: each program runs once, and the Quest advances once.
                    click(server, visitor, hitbox, true);
                    assertEquals(List.of("sat", "stood"), messages.stream().sorted().toList());
                    await(server, () -> quest.progressVariable(visitor.getUniqueId()) == 1);
                    await(server, () -> quest.objective(visitor.getUniqueId()).orElseThrow().current() == 1);
                    assertFalse(quest.objective(visitor.getUniqueId()).orElseThrow().completed());

                    // Protection denies the click: nothing starts and the Quest stays where it is.
                    Listener protection = new Listener() {
                        @EventHandler(priority = EventPriority.HIGH) public void deny(PlayerInteractEntityEvent event) { event.setCancelled(true); }
                    };
                    server.getPluginManager().registerEvents(protection, plugin);
                    click(server, visitor, hitbox, false);
                    HandlerList.unregisterAll(protection);
                    assertEquals(2, messages.size());
                    assertEquals(1, quest.progressVariable(visitor.getUniqueId()));

                    // Sneaking: the standing-only graph stays still; the objective completes.
                    visitor.setSneaking(true);
                    click(server, visitor, hitbox, false);
                    assertEquals(List.of("sat", "sat", "stood"), messages.stream().sorted().toList());
                    await(server, () -> quest.objective(visitor.getUniqueId()).orElseThrow().completed());
                    assertEquals(2, quest.progressVariable(visitor.getUniqueId()));
                    visitor.setSneaking(false);

                    // A closed program's subscription is gone with it; the others still run.
                    sit.close();
                    progress.close();
                    assertEquals(1, furniture.events().subscriptions());
                    click(server, visitor, hitbox, false);
                    assertEquals(List.of("sat", "sat", "stood", "stood"), messages.stream().sorted().toList());

                    // A publication that no longer has the Item as furniture: nothing is delivered.
                    active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
                    click(server, visitor, hitbox, false);
                    assertEquals(4, messages.size());

                    standing.close();
                    assertEquals(0, furniture.events().subscriptions(), "every graph's subscription closed with its program");
                }
            } finally {
                HandlerList.unregisterAll(blockListener);
                HandlerList.unregisterAll(furnitureListener);
                furniture.close();
                blocks.close();
                furnitureJournal.retire();
                blockJournal.retire();
            }
        } finally {
            MockBukkit.unmock();
        }
    }

    /** {@code theatron:item.furniture-interact} for the chair, then a Player message. */
    private static JsonObject message(java.util.Map<String, JsonObject> entries, String filter, String message) {
        JsonObject configuration = JsonParser.parseString(filter).getAsJsonObject();
        configuration.add("item", JsonParser.parseString("{\"kind\":\"theatron:item\",\"key\":\"" + KEY + "\"}"));
        return graph(entries, """
            {"protocol":1,"scope":"player","executionOrder":["chair","message"],"nodes":[
              {"id":"chair","entryId":"theatron:item.furniture-interact","configuration":%s,"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"%s"},"execution":[],"inputs":[]}
            ]}
            """.formatted(configuration, message));
    }

    /** {@code theatron:item.furniture-interact} for the chair, then one more on the Quest objective's progress variable. */
    private static JsonObject progress(java.util.Map<String, JsonObject> entries) {
        return graph(entries, """
            {"protocol":1,"scope":"player","executionOrder":["chair","count"],"nodes":[
              {"id":"chair","entryId":"theatron:item.furniture-interact","configuration":{"item":{"kind":"theatron:item","key":"%s"}},"execution":[{"output":"out","node":"count","input":"in"}],"inputs":[]},
              {"id":"count","entryId":"theatron:story.integer-add","configuration":{"variable":{"kind":"theatron:variable.integer","key":"%s"},"value":1},"execution":[],"inputs":[]}
            ]}
            """.formatted(KEY, PROGRESS));
    }

    private static JsonObject graph(java.util.Map<String, JsonObject> entries, String json) {
        var graph = JsonParser.parseString(json).getAsJsonObject();
        graph.getAsJsonArray("nodes").forEach(raw -> {
            var node = raw.getAsJsonObject();
            node.addProperty("revision", 1);
            node.addProperty("entrySha256", CanonicalJson.digest(entries.get(node.get("entryId").getAsString())));
        });
        return graph;
    }

    /** One click in its own tick (Paper's off-hand repeat in the same tick when asked), then the ticks the graphs need. */
    private static void click(ServerMock server, PlayerMock player, Entity hitbox, boolean bothHands) throws InterruptedException {
        server.getScheduler().performOneTick();
        server.getPluginManager().callEvent(new PlayerInteractEntityEvent(player, hitbox, EquipmentSlot.HAND));
        if (bothHands) server.getPluginManager().callEvent(new PlayerInteractEntityEvent(player, hitbox, EquipmentSlot.OFF_HAND));
        for (int tick = 0; tick < 10; tick++) {
            server.getScheduler().performOneTick();
            Thread.sleep(2);
        }
    }

    /** Ticks the server until the condition holds, bounded; never waits on a future the test did not drive. */
    private static void await(ServerMock server, BooleanSupplier condition) throws InterruptedException {
        long deadline = System.nanoTime() + java.time.Duration.ofSeconds(10).toNanos();
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) {
            server.getScheduler().performOneTick();
            Thread.sleep(1);
        }
        assertTrue(condition.getAsBoolean(), "condition not reached within 10 s of ticks");
    }
}
