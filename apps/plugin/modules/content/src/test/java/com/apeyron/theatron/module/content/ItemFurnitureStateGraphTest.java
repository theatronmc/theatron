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
import org.bukkit.event.HandlerList;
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
import java.util.Optional;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.BooleanSupplier;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

/**
 * The verified Item package's {@code theatron:item.furniture-state} roots Flow graphs on a committed furniture state change, through
 * Content's {@code theatron:furniture-events} 1.2.0 bound by the real coordinator, and composes with an existing Quest: a graph
 * filtered on the lit state writes the Quest objective's progress variable through the Story package, and Quest's own projection
 * advances. A click whose transition the player may not take, and a change into another state, advance nothing.
 */
final class ItemFurnitureStateGraphTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String PROGRESS = "story:lamps_lit";
    private static final Logger LOGGER = Logger.getLogger("item-furniture-state-graph-test");

    @TempDir Path root;

    @Test void aVerifiedGraphRootsOnACommittedStateChangeAndAdvancesAnExistingQuestOnlyIntoItsState() throws Exception {
        ServerMock server = MockBukkit.mock();
        try {
            var plugin = MockBukkit.createMockPlugin();
            WorldMock world = server.addSimpleWorld("furniture");
            world.loadChunk(0, 0);
            String chair = ContentFurnitureProfileContractTest.CHAIR;
            // Off and on: switching on is anyone's, switching off needs lamp.switch.
            ContentPlan plan = ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(
                chair.substring(0, chair.length() - 1) + "," + ContentFurnitureProfileContractTest.LAMP_STATES + "}"));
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
                 var quest = new QuestObjectiveFixture(root.resolve("story.sqlite"), "story:lamplighter", PROGRESS, 2)) {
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
                    var changed = host.prepareGraph("changed", message(entries));
                    var lit = host.prepareGraph("lit", progress(entries));
                    for (var program : List.of(changed, lit)) { program.stage(); program.activate(); }
                    assertEquals(2, furniture.events().subscriptions());

                    // A player places the lamp: no state changed, no graph starts.
                    PlayerMock builder = server.addPlayer();
                    builder.teleport(new Location(world, 8.5, 100, 8.5, 180, 0));
                    builder.getInventory().setItemInMainHand(active.createItem(KEY, 1));
                    world.getBlockAt(2, 63, 2).setType(Material.STONE);
                    server.getPluginManager().callEvent(new PlayerInteractEvent(builder, Action.RIGHT_CLICK_BLOCK,
                        builder.getInventory().getItemInMainHand(), world.getBlockAt(2, 63, 2), BlockFace.UP, EquipmentSlot.HAND));
                    var anchor = new com.apeyron.theatron.api.world.BlockPosition(world.getUID(), 2, 64, 2);
                    await(server, () -> furniture.at(anchor).filter(record -> furniture.usable(record.instanceId())).isPresent());
                    ContentFurnitureInstance lamp = furniture.at(anchor).orElseThrow();
                    Entity hitbox = world.getEntity(lamp.entities().get(1));
                    server.getScheduler().performTicks(5);
                    assertTrue(messages.isEmpty());

                    PlayerMock visitor = server.addPlayer();
                    visitor.teleport(new Location(world, 2.5, 64, 4.5, 180, 0));
                    quest.playerAvailable(visitor.getUniqueId());
                    await(server, () -> quest.status(visitor.getUniqueId()) == QuestRuntime.Status.ACTIVE);

                    // Switched on with both hands in one click: one change, each program once, the Quest advances once.
                    click(server, visitor, hitbox, true);
                    assertEquals(Optional.of("lamp:on"), furniture.instance(lamp.instanceId()).orElseThrow().state());
                    assertEquals(List.of("changed"), messages);
                    await(server, () -> quest.objective(visitor.getUniqueId()).orElseThrow().current() == 1);

                    // Switching off needs lamp.switch: refused, nothing changes and nothing starts.
                    click(server, visitor, hitbox, false);
                    assertEquals(Optional.of("lamp:on"), furniture.instance(lamp.instanceId()).orElseThrow().state());
                    assertEquals(1, messages.size());

                    // With it, switched off: the unfiltered graph runs, the lit one does not.
                    visitor.addAttachment(plugin, "lamp.switch", true);
                    click(server, visitor, hitbox, false);
                    assertEquals(Optional.of("lamp:off"), furniture.instance(lamp.instanceId()).orElseThrow().state());
                    assertEquals(2, messages.size());
                    assertEquals(1, quest.progressVariable(visitor.getUniqueId()));

                    // On again: the objective completes.
                    click(server, visitor, hitbox, false);
                    assertEquals(3, messages.size());
                    await(server, () -> quest.objective(visitor.getUniqueId()).orElseThrow().completed());
                    assertEquals(2, quest.progressVariable(visitor.getUniqueId()));
                    assertEquals(3, furniture.instance(lamp.instanceId()).orElseThrow().stateRevision());

                    changed.close();
                    lit.close();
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

    /** {@code theatron:item.furniture-state} for the lamp, any state, then a Player message. */
    private static JsonObject message(java.util.Map<String, JsonObject> entries) {
        return graph(entries, """
            {"protocol":1,"scope":"player","executionOrder":["lamp","message"],"nodes":[
              {"id":"lamp","entryId":"theatron:item.furniture-state","configuration":{"item":{"kind":"theatron:item","key":"%s"}},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
              {"id":"message","entryId":"theatron:player.message","configuration":{"message":"changed"},"execution":[],"inputs":[]}
            ]}
            """.formatted(KEY));
    }

    /** {@code theatron:item.furniture-state} into the lit state, then one more on the Quest objective's progress variable. */
    private static JsonObject progress(java.util.Map<String, JsonObject> entries) {
        return graph(entries, """
            {"protocol":1,"scope":"player","executionOrder":["lamp","count"],"nodes":[
              {"id":"lamp","entryId":"theatron:item.furniture-state","configuration":{"item":{"kind":"theatron:item","key":"%s"},"into":"lamp:on"},"execution":[{"output":"out","node":"count","input":"in"}],"inputs":[]},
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
