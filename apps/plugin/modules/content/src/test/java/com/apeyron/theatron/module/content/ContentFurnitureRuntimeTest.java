package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ContentPlacementPreflight;
import com.apeyron.theatron.api.content.ContentRemovalPreflight;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.ExplosionResult;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.TreeType;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.Item;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.block.BlockDispenseEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFertilizeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockGrowEvent;
import org.bukkit.event.block.BlockIgniteEvent;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPhysicsEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.block.BlockSpreadEvent;
import org.bukkit.event.block.SpongeAbsorbEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.StructureGrowEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * Furniture profiles on actual world cells: reservation, a later tick's commit through one placement preflight naming every
 * occupied cell, the tagged group and its compensation, removal through break preflights, blocking cells under the block
 * runtime's guard, the ceilings, the journal and a graceful restart. Disk and later ticks are queues the test drives, so no
 * future is ever waited on.
 */
final class ContentFurnitureRuntimeTest {
    private static final String KEY = ContentFurnitureProfileContractTest.KEY;
    private static final String MARBLE = "theatron:marble";
    private static final String TABLE = ContentFurnitureProfileContractTest.TABLE;
    private static final String CHAIR = ContentFurnitureProfileContractTest.CHAIR;
    /** Two cells in a column: the lower one blocks, the upper one only holds the tall hitbox. */
    private static final String LAMP = ContentFurnitureProfileContractTest.profile("cardinal",
        "[{\"x\":0,\"y\":0,\"z\":0},{\"x\":0,\"y\":1,\"z\":0}]", "[{\"x\":0,\"y\":0,\"z\":0}]",
        "[{\"x\":0,\"y\":0,\"z\":0,\"width\":1,\"height\":2}]");
    private static final Logger LOGGER = Logger.getLogger("content-furniture-runtime-test");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronFurniture");
        world = server.addSimpleWorld("furniture");
        world.loadChunk(0, 0);
        world.loadChunk(1, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Placement.

    @Test
    void reservesWithoutWaitingThenCommitsTheGroupOnALaterTickThroughOnePreflightNamingEveryCell() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            Block support = solid(2, 63, 2, Material.STONE);
            // Looking north (yaw 180), the table faces south and extends east.
            PlayerMock player = player(h.stack(5), 180);
            List<BlockPlaceEvent> placements = audit(BlockPlaceEvent.class);
            List<BukkitContentPlacementEvents.Placed> placed = new ArrayList<>();
            Listener placedObserver = new Listener() {
                @EventHandler public void on(BukkitContentPlacementEvents.Placed event) { placed.add(event); }
            };
            server.getPluginManager().registerEvents(placedObserver, plugin);
            List<String> itemPlaces = new ArrayList<>();
            var observations = new ItemExtensionRuntime(h.active, org.bukkit.Bukkit::isPrimaryThread, () -> 0, error -> fail(error));
            observations.subscribe(ItemEventsContract.Kind.PLACE, new RuntimeResourceReference("theatron:item", KEY),
                occurrence -> itemPlaces.add(occurrence.kind().name()));
            server.getPluginManager().registerEvents(observations, plugin);
            try {
                PlayerInteractEvent click = click(player, support, BlockFace.UP);

                // The event only reserved: its native use is cancelled, and nothing touched the world or the disk.
                assertEquals(Event.Result.DENY, click.useItemInHand());
                assertEquals(Event.Result.DENY, click.useInteractedBlock());
                BlockPosition anchor = at(2, 64, 2);
                BlockPosition east = at(3, 64, 2);
                ContentFurnitureInstance pending = h.furniture.at(anchor).orElseThrow();
                assertEquals(ContentFurnitureInstance.Status.PENDING, pending.status());
                assertEquals(pending, h.furniture.at(east).orElseThrow(), "every occupied cell is reserved");
                assertTrue(displays().isEmpty());
                assertEquals(5, amount(player));
                assertNull(journal(h, anchor));

                h.io.runAll();
                JsonObject written = journal(h, anchor);
                assertEquals(FileContentFurnitureJournal.SCHEMA_VERSION, written.get("schemaVersion").getAsInt());
                assertEquals("pending", record(written).get("status").getAsString());
                assertTrue(displays().isEmpty(), "pending is written before the world changes");
                assertTrue(placements.isEmpty());

                h.main.runAll();
                assertEquals(1, placements.size(), "one protection event for the whole footprint");
                BlockPlaceEvent preflight = placements.get(0);
                assertTrue(preflight instanceof ContentPlacementPreflight);
                assertTrue(preflight instanceof BlockMultiPlaceEvent);
                assertEquals(Set.of(anchor, east), positions(((BlockMultiPlaceEvent) preflight).getReplacedBlockStates()));
                assertEquals(Material.BARRIER, block(anchor).getType());
                assertEquals(Material.BARRIER, block(east).getType());
                ContentFurnitureInstance committed = h.furniture.at(anchor).orElseThrow();
                assertEquals(ContentFurnitureInstance.Status.COMMITTED, committed.status());
                assertEquals(2, committed.entities().size());
                ItemDisplay display = (ItemDisplay) world.getEntity(committed.entities().get(0));
                Interaction hitbox = (Interaction) world.getEntity(committed.entities().get(1));
                assertEquals(List.of(display), displays());
                assertEquals(List.of(hitbox), hitboxes());
                for (Entity entity : List.of(display, hitbox)) {
                    assertEquals(committed.instanceId().toString(), entity.getPersistentDataContainer()
                        .get(ContentFurnitureRuntime.INSTANCE_KEY, PersistentDataType.STRING));
                    assertEquals(KEY, entity.getPersistentDataContainer().get(ContentFurnitureRuntime.ITEM_KEY, PersistentDataType.STRING));
                    assertTrue(entity.isPersistent());
                }
                assertEquals(KEY, h.items.itemKey(display.getItemStack()), "the Item's own presentation, reused as it is");
                assertEquals(3.0, hitbox.getLocation().getX(), 1e-9, "the hitbox over both cells");
                assertEquals(64.0, hitbox.getLocation().getY(), 1e-9);
                assertEquals(2.5, hitbox.getLocation().getZ(), 1e-9);
                assertEquals(1.0, hitbox.getInteractionWidth(), 1e-6);
                assertEquals(4, amount(player), "exactly one Item consumed");
                assertEquals(1, placed.size(), "one typed placed occurrence after the commit");
                assertEquals(List.of("PLACE"), itemPlaces);

                h.settle();
                JsonObject durable = record(journal(h, anchor));
                assertEquals("committed", durable.get("status").getAsString());
                assertEquals(committed.instanceId().toString(), durable.get("instanceId").getAsString());
                assertEquals(2, durable.getAsJsonArray("entities").size());
                assertEquals(0, durable.get("orientation").getAsInt());
                assertEquals(0, durable.get("stateRevision").getAsInt());
                assertEquals(h.profile().revision(), durable.get("profileRevision").getAsString());
                assertEquals(new ContentFurnitureRuntime.Health("ready", 1, 0, 0, 0, 0), h.furniture.health());
                assertEquals(List.of(ContentFurnitureRuntime.Resolution.COMMITTED), h.resolutions);
            } finally {
                HandlerList.unregisterAll(observations);
                HandlerList.unregisterAll(placedObserver);
                observations.close();
            }
        }
    }

    @Test
    void placesAgainstEveryFaceItsProfileAllowsAndOnlyOnAnAllowedSupport() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            PlayerMock player = player(h.stack(3), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(player, solid(6, 64, 2, Material.STONE), BlockFace.WEST);
            click(player, solid(10, 70, 2, Material.STONE), BlockFace.DOWN);
            h.settle();
            for (BlockPosition anchor : List.of(at(2, 64, 2), at(5, 64, 2), at(10, 69, 2))) {
                assertEquals(ContentFurnitureInstance.Status.COMMITTED, h.furniture.at(anchor).orElseThrow().status(), anchor.toString());
            }
            assertEquals(0, amount(player));
        }
        String floorOnPlanks = ContentFurnitureProfileContractTest.profile("{\"floor\":true,\"wall\":false,\"ceiling\":false}",
            "[{\"effect\":\"allow\",\"block\":\"minecraft:oak_planks\"}]", "cardinal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]",
            "[" + ContentFurnitureProfileContractTest.HITBOX + "]");
        try (Harness h = new Harness(plan(floorOnPlanks), root.resolve("filtered"))) {
            ItemStack stack = h.stack(3);
            PlayerMock player = player(stack, 0);
            assertEquals(ContentFurnitureRuntime.Placement.FACE, place(h, player, solid(2, 64, 8, Material.OAK_PLANKS), BlockFace.WEST));
            assertEquals(ContentFurnitureRuntime.Placement.FACE, place(h, player, solid(2, 70, 8, Material.OAK_PLANKS), BlockFace.DOWN));
            assertEquals(ContentFurnitureRuntime.Placement.SUPPORT, place(h, player, solid(4, 63, 8, Material.STONE), BlockFace.UP));
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, solid(6, 63, 8, Material.OAK_PLANKS), BlockFace.UP));
            h.settle();
            assertEquals(2, amount(player));
        }
    }

    @Test
    void rotationSnapsToTheProfilesStepsAndTheFootprintTurnsWithIt() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            // Player yaw, then the orientation it gives and the second cell's offset from the anchor.
            float[] yaws = {180, -90, 0, 90};
            int[][] expected = {{0, 1, 0}, {2, 0, 1}, {4, -1, 0}, {6, 0, -1}};
            for (int index = 0; index < yaws.length; index++) {
                int x = 2 + 4 * index;
                click(player(h.stack(1), yaws[index]), solid(x, 63, 8, Material.STONE), BlockFace.UP);
                h.settle();
                ContentFurnitureInstance table = h.furniture.at(at(x, 64, 8)).orElseThrow();
                assertEquals(expected[index][0], table.orientation(), "yaw " + yaws[index]);
                BlockPosition second = at(x + expected[index][1], 64, 8 + expected[index][2]);
                assertEquals(List.of(at(x, 64, 8), second), table.cells());
                assertEquals(Material.BARRIER, block(second).getType());
                Entity display = world.getEntity(table.entities().get(0));
                assertEquals(expected[index][0] * 45, Math.floorMod(Math.round(display.getLocation().getYaw()), 360));
                Entity hitbox = world.getEntity(table.entities().get(1));
                assertEquals(x + 0.5 + expected[index][1] * 0.5, hitbox.getLocation().getX(), 1e-9);
                assertEquals(8.5 + expected[index][2] * 0.5, hitbox.getLocation().getZ(), 1e-9);
            }
        }
        String diagonal = ContentFurnitureProfileContractTest.profile("diagonal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]",
            "[" + ContentFurnitureProfileContractTest.HITBOX + "]");
        try (Harness h = new Harness(plan(diagonal), root.resolve("diagonal"))) {
            click(player(h.stack(1), 30), solid(2, 63, 12, Material.STONE), BlockFace.UP);
            h.settle();
            ContentFurnitureInstance chair = h.furniture.at(at(2, 64, 12)).orElseThrow();
            assertEquals(5, chair.orientation(), "eighth turns");
            assertEquals(225, Math.floorMod(Math.round(world.getEntity(chair.entities().get(0)).getLocation().getYaw()), 360));
        }
        String fixed = ContentFurnitureProfileContractTest.profile("fixed", "[{\"x\":0,\"y\":0,\"z\":0}]", "[]",
            "[" + ContentFurnitureProfileContractTest.HITBOX + "]");
        try (Harness h = new Harness(plan(fixed), root.resolve("fixed"))) {
            click(player(h.stack(1), 90), solid(2, 63, 14, Material.STONE), BlockFace.UP);
            h.settle();
            assertEquals(0, h.furniture.at(at(2, 64, 14)).orElseThrow().orientation());
        }
    }

    @Test
    void everyRefusalKeepsTheItemAndLeavesTheWorldAndTheJournalAsTheyWere() throws Exception {
        try (Harness h = new Harness(mixed(TABLE))) {
            ItemStack stack = h.stack(64);
            PlayerMock player = player(stack, 180);
            assertEquals(ContentFurnitureRuntime.Placement.NOT_FURNITURE, h.furniture.place(player, EquipmentSlot.HAND,
                new ItemStack(Material.STONE), solid(1, 63, 1, Material.STONE), BlockFace.UP));
            assertEquals(ContentFurnitureRuntime.Placement.NOT_FURNITURE, h.furniture.place(player, EquipmentSlot.HAND,
                h.stack(MARBLE, 1), solid(1, 63, 1, Material.STONE), BlockFace.UP), "a custom block Item is not furniture");
            assertEquals(ContentFurnitureRuntime.Placement.NATIVE_USE, place(h, player, solid(1, 63, 3, Material.CHEST), BlockFace.UP));
            for (GameMode mode : List.of(GameMode.ADVENTURE, GameMode.SPECTATOR)) {
                player.setGameMode(mode);
                assertEquals(ContentFurnitureRuntime.Placement.GAME_MODE, place(h, player, solid(1, 63, 5, Material.STONE), BlockFace.UP));
            }
            player.setGameMode(GameMode.SURVIVAL);
            assertEquals(ContentFurnitureRuntime.Placement.HEIGHT,
                place(h, player, solid(1, world.getMaxHeight() - 1, 5, Material.STONE), BlockFace.UP));
            // The second cell would lie in the next chunk: one instance, one journal file.
            assertEquals(ContentFurnitureRuntime.Placement.CHUNK, place(h, player, solid(15, 63, 5, Material.STONE), BlockFace.UP));
            assertEquals(ContentFurnitureRuntime.Placement.UNLOADED, place(h, player, solid(80, 63, 80, Material.STONE), BlockFace.UP));
            world.getWorldBorder().setCenter(0, 0);
            world.getWorldBorder().setSize(8);
            assertEquals(ContentFurnitureRuntime.Placement.BORDER, place(h, player, solid(12, 63, 10, Material.STONE), BlockFace.UP));
            world.getWorldBorder().setSize(1_000);
            solid(4, 64, 7, Material.DIRT);
            assertEquals(ContentFurnitureRuntime.Placement.OCCUPIED, place(h, player, solid(3, 63, 7, Material.STONE), BlockFace.UP));
            // A custom block's reserved (still air) cell and another furniture's reserved cells are taken.
            PlayerMock builder = player(h.stack(MARBLE, 4), 0);
            click(builder, solid(6, 63, 9, Material.STONE), BlockFace.UP);
            assertEquals(ContentBlockRuntime.Ownership.OWNED, h.blocks.ownership(at(6, 64, 9)));
            assertEquals(Material.AIR, block(at(6, 64, 9)).getType());
            assertEquals(ContentFurnitureRuntime.Placement.OCCUPIED, place(h, player, solid(5, 63, 9, Material.STONE), BlockFace.UP));
            PlayerMock other = player(h.stack(4), 180);
            click(other, solid(8, 63, 11, Material.STONE), BlockFace.UP);
            assertEquals(ContentFurnitureRuntime.Placement.OCCUPIED, place(h, player, solid(7, 63, 11, Material.STONE), BlockFace.UP));
            // A player standing in a cell, or a display placement already there.
            PlayerMock bystander = server.addPlayer();
            bystander.teleport(new Location(world, 11.5, 64, 13.5));
            assertEquals(ContentFurnitureRuntime.Placement.ENTITY, place(h, player, solid(10, 63, 13, Material.STONE), BlockFace.UP));
            LegacyDisplayFixture.stage(new Location(world, 3.5, 64, 13.5), h.stack(1), BukkitLegacyPlaceableRemover.CONTENT_KEY, KEY);
            assertEquals(ContentFurnitureRuntime.Placement.ENTITY, place(h, player, solid(2, 63, 13, Material.STONE), BlockFace.UP));
            // One Item, one outstanding reservation.
            PlayerMock single = player(h.stack(1), 180);
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, single, solid(2, 63, 15, Material.STONE), BlockFace.UP));
            assertEquals(ContentFurnitureRuntime.Placement.CAPACITY, place(h, single, solid(5, 63, 15, Material.STONE), BlockFace.UP));

            h.settle();
            assertEquals(64, amount(player), "no refusal consumed anything");
            for (BlockPosition refused : List.of(at(1, 64, 5), at(16, 64, 5), at(4, 64, 7), at(3, 64, 7), at(5, 64, 9), at(7, 64, 11),
                at(10, 64, 13), at(2, 64, 13), at(5, 64, 15))) {
                assertTrue(h.furniture.at(refused).isEmpty(), refused.toString());
            }
            assertEquals(Material.STONE, block(at(6, 64, 9)).getType(), "the custom block that held the cell stood");
            assertEquals(2, h.furniture.cachedRecords().size(), "only the two reservations that were free committed");
        }
    }

    @Test
    void protectionRefusingAnyOneCellRefusesTheWholePlacementFailClosed() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(5), 180);
            List<BukkitContentPlacementEvents.Placed> placed = new ArrayList<>();
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(BlockPlaceEvent event) {
                    // A region covering only the table's second cell.
                    if (event instanceof BlockMultiPlaceEvent multi
                        && multi.getReplacedBlockStates().stream().anyMatch(state -> state.getX() == 3)) event.setCancelled(true);
                }

                @EventHandler public void on(BukkitContentPlacementEvents.Placed event) { placed.add(event); }
            };
            server.getPluginManager().registerEvents(protection, plugin);
            try {
                click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
                h.settle();
            } finally {
                HandlerList.unregisterAll(protection);
            }
            assertTrue(displays().isEmpty());
            assertTrue(hitboxes().isEmpty());
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType());
            assertEquals(Material.AIR, block(at(3, 64, 2)).getType());
            assertEquals(5, amount(player));
            assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
            assertNull(journal(h, at(2, 64, 2)), "a released reservation leaves no file behind");
            assertTrue(placed.isEmpty(), "a refused placement is never observed");
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.DENIED), h.resolutions);
        }
    }

    @Test
    void aReservationGoneStaleIsReleasedAtItsCommitWithTheItemKept() throws Exception {
        ContentPlan plan = plan(CHAIR);
        try (Harness h = new Harness(plan)) {
            PlayerMock player = player(h.stack(8), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            player.getInventory().setHeldItemSlot(1);
            h.settle();
            player.getInventory().setHeldItemSlot(0);

            click(player, solid(4, 63, 2, Material.STONE), BlockFace.UP);
            world.getBlockAt(4, 64, 2).setType(Material.STONE);
            h.settle();

            ItemStack held = player.getInventory().getItemInMainHand().clone();
            click(player, solid(6, 63, 2, Material.STONE), BlockFace.UP);
            player.getInventory().setItemInMainHand(new ItemStack(Material.STONE));
            h.settle();
            player.getInventory().setItemInMainHand(held);

            click(player, solid(8, 63, 2, Material.STONE), BlockFace.UP);
            h.active.activate(new ContentPlan(plan.acquiredDeploymentId(), plan.presentationInputHash(), plan.items(), plan.recipes()));
            h.settle();

            assertEquals(List.of(ContentFurnitureRuntime.Resolution.STALE, ContentFurnitureRuntime.Resolution.STALE,
                ContentFurnitureRuntime.Resolution.STALE, ContentFurnitureRuntime.Resolution.STALE), h.resolutions);
            assertTrue(displays().isEmpty());
            assertEquals(8, amount(player));
            assertEquals(0, h.furniture.health().cached());
        }
    }

    @Test
    void aSpawnFailingPartWayRemovesOnlyTheEntitiesThisAttemptMade() throws Exception {
        String triple = ContentFurnitureProfileContractTest.profile("cardinal", "[{\"x\":0,\"y\":0,\"z\":0}]", "[{\"x\":0,\"y\":0,\"z\":0}]",
            "[{\"x\":0,\"y\":0,\"z\":0,\"width\":0.5,\"height\":0.5},{\"x\":0,\"y\":0.5,\"z\":0,\"width\":0.5,\"height\":0.5},"
                + "{\"x\":0.25,\"y\":0,\"z\":0.25,\"width\":0.5,\"height\":0.5}]");
        try (Harness h = new Harness(plan(triple))) {
            // Lookalikes where the furniture will stand: the same Item, even the same Item tag.
            ItemDisplay twin = world.spawn(new Location(world, 2.5, 64.5, 2.5), ItemDisplay.class, entity -> {
                entity.setItemStack(h.stack(1));
                entity.getPersistentDataContainer().set(ContentFurnitureRuntime.ITEM_KEY, PersistentDataType.STRING, KEY);
                entity.getPersistentDataContainer().set(ContentFurnitureRuntime.INSTANCE_KEY, PersistentDataType.STRING,
                    UUID.randomUUID().toString());
            });
            Interaction twinBox = world.spawn(new Location(world, 2.5, 64, 2.5), Interaction.class, entity ->
                entity.getPersistentDataContainer().set(ContentFurnitureRuntime.ITEM_KEY, PersistentDataType.STRING, KEY));
            AtomicInteger spawns = new AtomicInteger();
            h.furniture.useSpawner((at, part, setup) -> {
                if (spawns.incrementAndGet() == 3) throw new IllegalStateException("the second hitbox could not spawn");
                return part == ContentFurnitureRuntime.Part.DISPLAY ? at.getWorld().spawn(at, ItemDisplay.class, setup::accept)
                    : at.getWorld().spawn(at, Interaction.class, setup::accept);
            });
            PlayerMock player = player(h.stack(3), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();

            assertEquals(3, spawns.get());
            assertEquals(List.of(twin), displays(), "only this attempt's display went");
            assertEquals(List.of(twinBox), hitboxes(), "only this attempt's hitbox went");
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType(), "the blocking cell was never left set");
            assertEquals(3, amount(player));
            assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
            assertNull(journal(h, at(2, 64, 2)));

            // An entity that came out invalid is compensated the same way.
            h.furniture.useSpawner((at, part, setup) -> {
                Entity made = at.getWorld().spawn(at, ItemDisplay.class, setup::accept);
                made.remove();
                return made;
            });
            click(player, world.getBlockAt(2, 63, 2), BlockFace.UP);
            h.settle();
            assertEquals(List.of(twin), displays());
            assertEquals(3, amount(player));
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.FAILED, ContentFurnitureRuntime.Resolution.FAILED), h.resolutions);
        }
    }

    @Test
    void creativePlacesWithoutConsumingAndRemovesWithoutDropping() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(3), 180);
            player.setGameMode(GameMode.CREATIVE);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            assertEquals(3, amount(player));
            ContentFurnitureInstance table = h.furniture.at(at(2, 64, 2)).orElseThrow();

            assertTrue(attack(player, world.getEntity(table.entities().get(1))).isCancelled());
            h.tick();
            assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty(), "nothing drops in Creative");
        }
    }

    // ---- Removal.

    @Test
    void anAttackOnAnOwnedHitboxRemovesTheGroupItsCellsAndItsRecordOnceWithOneDropSet() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(2), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            ContentFurnitureInstance table = h.furniture.at(at(2, 64, 2)).orElseThrow();
            Entity display = world.getEntity(table.entities().get(0));
            Entity hitbox = world.getEntity(table.entities().get(1));
            List<BlockBreakEvent> breaks = audit(BlockBreakEvent.class);
            List<String> itemBreaks = new ArrayList<>();
            var observations = new ItemExtensionRuntime(h.active, org.bukkit.Bukkit::isPrimaryThread, () -> 0, error -> fail(error));
            observations.subscribe(ItemEventsContract.Kind.BREAK, new RuntimeResourceReference("theatron:item", KEY),
                occurrence -> itemBreaks.add(occurrence.kind().name()));
            server.getPluginManager().registerEvents(observations, plugin);
            try {
                assertTrue(attack(player, hitbox).isCancelled(), "an owned entity never takes damage");
                assertTrue(attack(player, hitbox).isCancelled(), "a second attack in the tick asks for nothing more");
                assertTrue(display.isValid() && hitbox.isValid(), "the attack itself changed nothing");
                assertTrue(breaks.isEmpty());

                h.tick();
                assertEquals(2, breaks.size(), "one protection preflight per occupied cell");
                assertTrue(breaks.stream().allMatch(event -> event instanceof ContentRemovalPreflight && !event.isDropItems()));
                assertEquals(Set.of(at(2, 64, 2), at(3, 64, 2)),
                    Set.copyOf(breaks.stream().map(event -> ContentBlockRuntime.position(event.getBlock())).toList()));
                assertFalse(display.isValid());
                assertFalse(hitbox.isValid());
                assertEquals(Material.AIR, block(at(2, 64, 2)).getType());
                assertEquals(Material.AIR, block(at(3, 64, 2)).getType());
                assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
                List<Item> drops = new ArrayList<>(world.getEntitiesByClass(Item.class));
                assertEquals(1, drops.size(), "one drop set");
                assertEquals(KEY, h.items.itemKey(drops.get(0).getItemStack()));
                assertEquals(1, drops.get(0).getItemStack().getAmount());
                assertTrue(itemBreaks.isEmpty(), "a removal's protection query is not a break the held Item made");

                h.settle();
                assertNull(journal(h, at(2, 64, 2)));
                assertEquals(new ContentFurnitureRuntime.Health("ready", 0, 0, 0, 0, 0), h.furniture.health());
                h.tick();
                assertEquals(1, world.getEntitiesByClass(Item.class).size(), "exactly once");
                assertEquals(List.of(ContentFurnitureRuntime.Resolution.COMMITTED, ContentFurnitureRuntime.Resolution.REMOVED), h.resolutions);
            } finally {
                HandlerList.unregisterAll(observations);
                observations.close();
            }
        }
    }

    @Test
    void aRefusedOrStaleRemovalLeavesEntitiesCellsInventoryAndRecordAsTheyWere() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(8), 180);
            for (int x : new int[] {2, 6}) click(player, solid(x, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            ContentFurnitureInstance first = h.furniture.at(at(2, 64, 2)).orElseThrow();
            ContentFurnitureInstance second = h.furniture.at(at(6, 64, 2)).orElseThrow();

            // Protection refuses one of the barriers: fail closed.
            Listener region = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(BlockBreakEvent event) { if (event.getBlock().getX() == 3) event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(region, plugin);
            attack(player, world.getEntity(first.entities().get(1)));
            h.tick();
            HandlerList.unregisterAll(region);

            // Another plugin refused the attack itself.
            Listener shield = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(EntityDamageByEntityEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(shield, plugin);
            attack(player, world.getEntity(first.entities().get(1)));
            h.tick();
            HandlerList.unregisterAll(shield);

            // The player can no longer remove anything by the time the unit runs.
            attack(player, world.getEntity(second.entities().get(1)));
            player.setGameMode(GameMode.ADVENTURE);
            h.tick();
            player.setGameMode(GameMode.SURVIVAL);

            // An entity carrying the tags but listed by no record is not the instance's, and an adventure player removes nothing.
            Interaction forged = world.spawn(new Location(world, 2.5, 64, 2.5), Interaction.class, entity -> entity
                .getPersistentDataContainer().set(ContentFurnitureRuntime.INSTANCE_KEY, PersistentDataType.STRING, first.instanceId().toString()));
            assertFalse(attack(player, forged).isCancelled(), "never touched");
            PlayerMock adventurer = player(null, 0);
            adventurer.setGameMode(GameMode.ADVENTURE);
            assertTrue(attack(adventurer, world.getEntity(first.entities().get(1))).isCancelled());
            h.tick();
            h.settle();

            assertEquals(List.of(ContentFurnitureRuntime.Resolution.DENIED, ContentFurnitureRuntime.Resolution.STALE), h.resolutions);
            assertTrue(forged.isValid());
            for (ContentFurnitureInstance table : List.of(first, second)) {
                assertEquals(table, h.furniture.at(table.anchor()).orElseThrow(), "the record stands");
                assertEquals("committed", record(journal(h, table.anchor()), table.instanceId()).get("status").getAsString());
                assertTrue(table.entities().stream().allMatch(id -> world.getEntity(id).isValid()));
                assertTrue(h.furniture.usable(table.instanceId()));
            }
            assertEquals(Material.BARRIER, block(at(3, 64, 2)).getType());
            assertEquals(Material.BARRIER, block(at(7, 64, 2)).getType());
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty());
            assertEquals(6, amount(player));
        }
    }

    @Test
    void aGroupChangedOutsideContentIsConflictedLiveAndAPlayersRemovalClosesWhatIsLeftWithNoDrop() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(8), 180);
            for (int x : new int[] {2, 6}) click(player, solid(x, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            ContentFurnitureInstance first = h.furniture.at(at(2, 64, 2)).orElseThrow();
            ContentFurnitureInstance second = h.furniture.at(at(6, 64, 2)).orElseThrow();
            List<String> closed = new ArrayList<>();
            h.furniture.onClose((instance, closure) -> closed.add(instance.anchor().x() + " " + closure));

            // Something else removed a display, and a command replaced a barrier, with no event Content could see.
            world.getEntity(first.entities().get(0)).remove();
            block(at(7, 64, 2)).setType(Material.STONE);
            PlayerMock creative = player(null, 0);
            creative.setGameMode(GameMode.CREATIVE);
            assertFalse(call(new BlockBreakEvent(block(at(7, 64, 2)), creative)).isCancelled(), "a changed cell is not kept empty");
            assertTrue(call(new BlockBreakEvent(block(at(6, 64, 2)), creative)).isCancelled(), "its barrier still is guarded");
            List<BlockBreakEvent> breaks = audit(BlockBreakEvent.class);

            attack(player, world.getEntity(first.entities().get(1)));
            attack(player, world.getEntity(second.entities().get(1)));
            h.tick();

            assertEquals(Set.of(at(2, 64, 2), at(3, 64, 2), at(6, 64, 2)), Set.copyOf(breakPositions(breaks)),
                "only the barriers it clears; never the stone that replaced one");
            for (ContentFurnitureInstance table : List.of(first, second)) {
                assertTrue(h.furniture.at(table.anchor()).isEmpty());
                assertTrue(table.entities().stream().noneMatch(id -> world.getEntity(id) != null && world.getEntity(id).isValid()));
                assertNull(journal(h, table.anchor()) == null ? null : recordOrNull(journal(h, table.anchor()), table.instanceId()));
            }
            assertEquals(Material.AIR, block(at(2, 64, 2)).getType());
            assertEquals(Material.STONE, block(at(7, 64, 2)).getType());
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty(), "a conflicted instance drops nothing");
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.CLOSED, ContentFurnitureRuntime.Resolution.CLOSED), h.resolutions);
            assertEquals(List.of("2 CONFLICTED", "6 CONFLICTED"), closed);
        }
    }

    // ---- What a real client can do, and what a removal asks protection about.

    @Test
    void aLeftClickOrDigStartOnAnOwnBarrierIsTheSameRemovalRequestAsAnAttackOnItsHitbox() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(8), 180);
            for (int x : new int[] {2, 6, 10}) click(player, solid(x, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            List<BlockBreakEvent> breaks = audit(BlockBreakEvent.class);

            // A survival left click on the second barrier: the click never digs it; the removal follows on a later tick.
            assertEquals(Event.Result.DENY, leftClick(player, block(at(3, 64, 2))).useInteractedBlock());
            assertTrue(h.furniture.at(at(2, 64, 2)).isPresent(), "the click itself changed nothing");
            h.tick();
            assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
            assertEquals(Set.of(at(2, 64, 2), at(3, 64, 2)), Set.copyOf(breakPositions(breaks)));
            assertEquals(1, world.getEntitiesByClass(Item.class).size());

            // A dig start, as a client the click did not stop or a plugin raises it: the same request, the dig refused.
            assertTrue(call(new BlockDamageEvent(player, block(at(6, 64, 2)), player.getInventory().getItemInMainHand(), false)).isCancelled());
            h.tick();
            assertTrue(h.furniture.at(at(6, 64, 2)).isEmpty());

            // A creative left click asks once; the creative break Paper would raise next stays refused and asks nothing more.
            PlayerMock creative = player(null, 0);
            creative.setGameMode(GameMode.CREATIVE);
            leftClick(creative, block(at(10, 64, 2)));
            assertTrue(call(new BlockBreakEvent(block(at(11, 64, 2)), creative)).isCancelled(), "a barrier is never broken as a block");
            h.tick();
            assertTrue(h.furniture.at(at(10, 64, 2)).isEmpty());
            assertEquals(2, world.getEntitiesByClass(Item.class).size(), "one drop set each, none in Creative");
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.REMOVED, ContentFurnitureRuntime.Resolution.REMOVED,
                ContentFurnitureRuntime.Resolution.REMOVED), h.resolutions);
        }
    }

    @Test
    void aLeftClickOrDigAnotherPluginRefusedFirstAsksForNothingAndAnyOtherBlockIsLeftAlone() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(2), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            Listener region = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(PlayerInteractEvent event) {
                    if (event.getAction() == Action.LEFT_CLICK_BLOCK) event.setUseInteractedBlock(Event.Result.DENY);
                }

                @EventHandler(priority = EventPriority.HIGH)
                public void deny(BlockDamageEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(region, plugin);
            try {
                leftClick(player, block(at(2, 64, 2)));
                call(new BlockDamageEvent(player, block(at(3, 64, 2)), player.getInventory().getItemInMainHand(), false));
            } finally {
                HandlerList.unregisterAll(region);
            }
            h.tick();
            assertTrue(h.furniture.at(at(2, 64, 2)).isPresent());
            assertTrue(h.resolutions.isEmpty());
            // A vanilla barrier and the support are not furniture's: the click is left as it was.
            assertEquals(Event.Result.ALLOW, leftClick(player, solid(8, 64, 8, Material.BARRIER)).useInteractedBlock());
            assertEquals(Event.Result.ALLOW, leftClick(player, block(at(2, 63, 2))).useInteractedBlock());
            assertFalse(call(new BlockDamageEvent(player, block(at(2, 63, 2)), player.getInventory().getItemInMainHand(), false))
                .isCancelled());
        }
    }

    @Test
    void aRemovalAsksProtectionOnlyAboutBlocksItChangesAndNeverRaisesABreakOnABlockItDoesNotOwn() throws Exception {
        try (Harness h = new Harness(plan(LAMP))) {
            PlayerMock player = player(h.stack(2), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            // Another player builds a chest into the upper cell, which holds only the hitbox.
            Block upper = block(at(2, 65, 2));
            assertFalse(call(new BlockPlaceEvent(upper, upper.getState(), block(at(2, 64, 2)), new ItemStack(Material.CHEST), player,
                true, EquipmentSlot.HAND)).isCancelled());
            upper.setType(Material.CHEST);
            List<BlockBreakEvent> breaks = audit(BlockBreakEvent.class);
            attack(player, world.getEntity(h.furniture.at(at(2, 64, 2)).orElseThrow().entities().get(1)));
            h.tick();
            assertEquals(List.of(at(2, 64, 2)), breakPositions(breaks), "the barrier it clears, never the chest");
            assertEquals(Material.CHEST, upper.getType());
            assertTrue(h.furniture.at(at(2, 64, 2)).isEmpty());
            assertEquals(1, world.getEntitiesByClass(Item.class).size());
        }
        try (Harness h = new Harness(plan(CHAIR), root.resolve("chair"))) {
            PlayerMock player = player(h.stack(3), 0);
            click(player, solid(2, 63, 6, Material.STONE), BlockFace.UP);
            click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            List<BlockBreakEvent> breaks = audit(BlockBreakEvent.class);
            // Hitbox-only furniture still asks protection once: at its anchor, an air cell of its own footprint.
            attack(player, world.getEntity(h.furniture.at(at(2, 64, 6)).orElseThrow().entities().get(1)));
            h.tick();
            assertEquals(List.of(at(2, 64, 6)), breakPositions(breaks));
            assertTrue(h.furniture.at(at(2, 64, 6)).isEmpty());

            // Once another player's block stands in its only cell, no break may be raised on that block: refused, nothing changes.
            breaks.clear();
            ContentFurnitureInstance chair = h.furniture.at(at(6, 64, 6)).orElseThrow();
            block(at(6, 64, 6)).setType(Material.DIRT);
            attack(player, world.getEntity(chair.entities().get(1)));
            h.tick();
            assertTrue(breaks.isEmpty());
            assertEquals(Material.DIRT, block(at(6, 64, 6)).getType());
            assertEquals(chair, h.furniture.at(at(6, 64, 6)).orElseThrow());
            assertTrue(chair.entities().stream().allMatch(id -> world.getEntity(id).isValid()));
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.REMOVED, ContentFurnitureRuntime.Resolution.STALE), h.resolutions);
        }
    }

    @Test
    void twoPlayersAskingInOneTickRemoveTheInstanceOnceWithOneDropSet() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock owner = player(h.stack(2), 180);
            PlayerMock other = player(null, 0);
            click(owner, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            ContentFurnitureInstance table = h.furniture.at(at(2, 64, 2)).orElseThrow();
            assertTrue(attack(owner, world.getEntity(table.entities().get(1))).isCancelled());
            assertEquals(ContentFurnitureRuntime.Attack.IGNORED, h.furniture.clicked(other, block(at(3, 64, 2)), false));
            assertTrue(attack(other, world.getEntity(table.entities().get(1))).isCancelled());
            h.tick();
            h.tick();
            assertEquals(1, world.getEntitiesByClass(Item.class).size());
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.REMOVED), h.resolutions);
        }
    }

    @Test
    void theTwoHundredFiftySixOperationCeilingIsSharedWithTheCustomBlockRuntime() throws Exception {
        try (Harness h = new Harness(mixed(CHAIR))) {
            for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) solid(x, 63, z, Material.STONE);
            List<PlayerMock> builders = new ArrayList<>();
            for (int index = 0; index < 4; index++) builders.add(player(h.stack(MARBLE, 64), 0));
            int reserved = 0;
            for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
                PlayerMock builder = builders.get(reserved++ / 64);
                assertEquals(ContentBlockRuntime.Placement.RESERVED, h.blocks.place(builder, EquipmentSlot.HAND,
                    builder.getInventory().getItemInMainHand(), world.getBlockAt(x, 63, z), BlockFace.UP, null));
            }
            PlayerMock player = player(h.stack(2), 0);
            assertEquals(ContentFurnitureRuntime.Placement.CAPACITY, place(h, player, solid(20, 63, 4, Material.STONE), BlockFace.UP));
            for (int tick = 0; tick < 40 && h.blocks.health().pending() > 0; tick++) h.tick();
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, world.getBlockAt(20, 63, 4), BlockFace.UP));
        }
        // A layer higher: the first run's custom blocks still stand, as plain blocks to a runtime on another journal.
        try (Harness h = new Harness(mixed(CHAIR), root.resolve("reverse"))) {
            for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) solid(x, 70, z, Material.STONE);
            List<PlayerMock> players = new ArrayList<>();
            for (int index = 0; index < 4; index++) players.add(player(h.stack(64), 0));
            int reserved = 0;
            for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) {
                assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, players.get(reserved++ / 64), world.getBlockAt(x, 70, z),
                    BlockFace.UP));
            }
            PlayerMock builder = player(h.stack(MARBLE, 2), 0);
            assertEquals(ContentBlockRuntime.Placement.CAPACITY, h.blocks.place(builder, EquipmentSlot.HAND,
                builder.getInventory().getItemInMainHand(), solid(20, 63, 4, Material.STONE), BlockFace.UP, null));
            assertEquals(0, h.blocks.operationsLeft(), "forces that remove custom blocks wait too");
        }
    }

    // ---- Paths the interim relied on.

    @Test
    void anUnreadableOrNewerChunkKeepsItsBarriersGuardedAndRefusesEveryPlacementThere() throws Exception {
        int run = 0;
        for (String body : List.of("{not json", "{\"schemaVersion\":99,\"records\":[]}")) {
            Path directory = root.resolve("unreadable-" + run++);
            Path file = directory.resolve("furniture/journal/" + world.getUID() + "/0_0.json");
            Files.createDirectories(file.getParent());
            Files.writeString(file, body);
            try (Harness h = new Harness(mixed(TABLE), directory)) {
                assertEquals(1, h.furniture.health().quarantined(), body);
                PlayerMock creative = player(null, 0);
                creative.setGameMode(GameMode.CREATIVE);
                assertTrue(call(new BlockBreakEvent(solid(3, 64, 3, Material.BARRIER), creative)).isCancelled(), "it may be furniture's");
                assertFalse(call(new BlockBreakEvent(solid(20, 64, 3, Material.BARRIER), creative)).isCancelled(), "a readable chunk's");
                PlayerMock builder = player(h.stack(MARBLE, 2), 0);
                assertEquals(ContentBlockRuntime.Placement.OCCUPIED, h.blocks.place(builder, EquipmentSlot.HAND,
                    builder.getInventory().getItemInMainHand(), solid(6, 63, 6, Material.STONE), BlockFace.UP, null));
                PlayerMock player = player(h.stack(2), 180);
                assertEquals(ContentFurnitureRuntime.Placement.UNAVAILABLE, place(h, player, solid(8, 63, 8, Material.STONE), BlockFace.UP));
                assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, solid(20, 63, 6, Material.STONE), BlockFace.UP));
            }
        }
        if (Files.exists(root.resolve("unreadable-1/furniture/journal/" + world.getUID() + "/0_0.json")))
            assertTrue(Files.readString(root.resolve("unreadable-1/furniture/journal/" + world.getUID() + "/0_0.json")).contains("99"),
                "a newer schema's file is left in place");
    }

    @Test
    void placementIsUnavailableWhileTheJournalIsStartingOrFailedAndBarriersStayGuarded() throws Exception {
        try (Harness h = new Harness(mixed(TABLE), root, false)) {
            assertEquals("starting", h.furniture.health().state());
            PlayerMock player = player(h.stack(2), 180);
            assertEquals(ContentFurnitureRuntime.Placement.UNAVAILABLE, place(h, player, solid(2, 63, 2, Material.STONE), BlockFace.UP));
            PlayerMock builder = player(h.stack(MARBLE, 2), 0);
            assertEquals(ContentBlockRuntime.Placement.UNAVAILABLE, h.blocks.place(builder, EquipmentSlot.HAND,
                builder.getInventory().getItemInMainHand(), solid(6, 63, 6, Material.STONE), BlockFace.UP, null),
                "a custom block is unavailable, not occupied, while furniture records are being listed");
            PlayerMock creative = player(null, 0);
            creative.setGameMode(GameMode.CREATIVE);
            assertTrue(call(new BlockBreakEvent(solid(8, 64, 8, Material.BARRIER), creative)).isCancelled());
            h.furniture.start();
            h.settle();
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, world.getBlockAt(2, 63, 2), BlockFace.UP));
        }
        Path broken = root.resolve("broken");
        Files.createDirectories(broken.resolve("furniture"));
        Files.writeString(broken.resolve("furniture/journal"), "not a directory");
        try (Harness h = new Harness(mixed(TABLE), broken)) {
            assertEquals("failed to start", h.furniture.health().state());
            PlayerMock player = player(h.stack(2), 180);
            assertEquals(ContentFurnitureRuntime.Placement.UNAVAILABLE, place(h, player, solid(2, 63, 10, Material.STONE), BlockFace.UP));
            PlayerMock creative = player(null, 0);
            creative.setGameMode(GameMode.CREATIVE);
            assertTrue(call(new BlockBreakEvent(solid(8, 64, 12, Material.BARRIER), creative)).isCancelled(),
                "every barrier stays guarded while a blocking profile is active");
            PlayerMock builder = player(h.stack(MARBLE, 2), 0);
            assertEquals(ContentBlockRuntime.Placement.RESERVED, h.blocks.place(builder, EquipmentSlot.HAND,
                builder.getInventory().getItemInMainHand(), solid(6, 63, 12, Material.STONE), BlockFace.UP, null));
        }
    }

    @Test
    void anOffHandPlacementConsumesFromTheOffHandAsItsOwnReservation() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            PlayerMock player = player(h.stack(1), 0);
            player.getInventory().setItemInOffHand(h.stack(2));
            PlayerInteractEvent offHand = call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK,
                player.getInventory().getItemInOffHand(), solid(2, 63, 2, Material.STONE), BlockFace.UP, EquipmentSlot.OFF_HAND));
            assertEquals(Event.Result.DENY, offHand.useItemInHand());
            // The main hand's single Item reserves on its own: one reservation per Item of each hand's stack.
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, solid(4, 63, 2, Material.STONE), BlockFace.UP));
            h.settle();
            assertEquals(1, player.getInventory().getItemInOffHand().getAmount());
            assertEquals(0, amount(player));
            assertEquals(2, h.furniture.cachedRecords().size());
        }
    }

    @Test
    void aChunkUnloadedBetweenReservationAndCommitIsStaleWithTheItemKeptAndThePlayerTold() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            PlayerMock player = player(h.stack(2), 0);
            click(player, solid(20, 63, 4, Material.STONE), BlockFace.UP);
            h.io.runAll();
            world.unloadChunk(1, 0);
            h.settle();
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.STALE), h.resolutions);
            assertEquals(2, amount(player));
            assertTrue(displays().isEmpty());
            assertTrue(plain(player.nextActionBar()).contains("something changed"));
            world.loadChunk(1, 0);
        }
    }

    @Test
    void removalFailurePathsLeaveEitherTheWorldOrTheRecordAsEvidence() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(8), 180);
            for (int x : new int[] {2, 6}) click(player, solid(x, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            h.resolutions.clear();
            ContentFurnitureInstance first = h.furniture.at(at(2, 64, 2)).orElseThrow();
            ContentFurnitureInstance second = h.furniture.at(at(6, 64, 2)).orElseThrow();

            // The world cannot be changed: the record stays removing, guarded and inert, and nothing drops.
            h.furniture.useRemover(entity -> { throw new IllegalStateException("entity removal refused"); });
            attack(player, world.getEntity(first.entities().get(1)));
            h.tick();
            h.furniture.useRemover(Entity::remove);
            assertEquals(ContentFurnitureInstance.Status.REMOVING, h.furniture.at(first.anchor()).orElseThrow().status());
            assertEquals(1, h.furniture.health().interrupted());
            assertEquals("removing", record(journal(h, first.anchor()), first.instanceId()).get("status").getAsString());
            assertTrue(first.entities().stream().allMatch(id -> world.getEntity(id).isValid()));
            assertEquals(Material.BARRIER, block(at(3, 64, 2)).getType());
            assertEquals(ContentFurnitureRuntime.Attack.IGNORED, h.furniture.clicked(player, block(at(3, 64, 2)), false));
            assertTrue(attack(player, world.getEntity(first.entities().get(1))).isCancelled());
            h.tick();
            assertTrue(world.getEntitiesByClass(Item.class).isEmpty());

            // A removal queued when Content stops leaves the world as it was.
            attack(player, world.getEntity(second.entities().get(1)));
            h.stop();
            assertTrue(second.entities().stream().allMatch(id -> world.getEntity(id).isValid()));
            assertEquals(Material.BARRIER, block(at(7, 64, 2)).getType());
            assertEquals("committed", record(journal(h, second.anchor()), second.instanceId()).get("status").getAsString());
        }
        // Elsewhere: the first run's stuck removal still stands in the world.
        try (Harness h = new Harness(plan(TABLE), root.resolve("unsaved"))) {
            PlayerMock player = player(h.stack(8), 180);
            click(player, solid(2, 63, 10, Material.STONE), BlockFace.UP);
            h.settle();
            ContentFurnitureInstance table = h.furniture.at(at(2, 64, 10)).orElseThrow();
            // Its chunk cannot be saved: a second reservation there fails, the Item kept, and its removal is refused too.
            h.journal.beforeWrite(chunk -> { throw new UncheckedIOException(new IOException("disk full")); });
            click(player, solid(6, 63, 10, Material.STONE), BlockFace.UP);
            h.settle();
            assertEquals("failing", h.furniture.health().state());
            assertTrue(ContentFurnitureStatusCommand.render(h.furniture.report()).contains(
                new ContentFurnitureStatusCommand.Line("Failing chunks", "1")));
            assertEquals(ContentFurnitureRuntime.Attack.IGNORED, h.furniture.clicked(player, block(at(3, 64, 10)), false));
            assertTrue(attack(player, world.getEntity(table.entities().get(1))).isCancelled());
            h.tick();
            assertEquals(table, h.furniture.at(at(2, 64, 10)).orElseThrow());
            assertTrue(table.entities().stream().allMatch(id -> world.getEntity(id).isValid()));
            assertEquals(7, amount(player));
            h.journal.beforeWrite(chunk -> {});
            for (int tick = 0; tick < 25; tick++) h.tick();
            assertEquals("ready", h.furniture.health().state());
            attack(player, world.getEntity(table.entities().get(1)));
            h.tick();
            assertTrue(h.furniture.at(at(2, 64, 10)).isEmpty());
        }
    }

    @Test
    void aRefusedPlacementTellsThePlayerWhyOnTheActionBar() throws Exception {
        try (Harness h = new Harness(plan(TABLE))) {
            PlayerMock player = player(h.stack(4), 180);
            // The second cell would lie in the next chunk: the rule the player must see.
            click(player, solid(15, 63, 5, Material.STONE), BlockFace.UP);
            assertTrue(plain(player.nextActionBar()).contains("chunk border"));
            solid(4, 64, 7, Material.DIRT);
            click(player, solid(3, 63, 7, Material.STONE), BlockFace.UP);
            assertTrue(plain(player.nextActionBar()).contains("free space"));
            player.setGameMode(GameMode.ADVENTURE);
            click(player, solid(2, 63, 9, Material.STONE), BlockFace.UP);
            assertTrue(plain(player.nextActionBar()).contains("game mode"));
            player.setGameMode(GameMode.SURVIVAL);
            click(player, world.getBlockAt(2, 63, 9), BlockFace.UP);
            h.settle();
            assertNull(player.nextActionBar(), "a placement that stands says nothing");
            assertEquals(3, amount(player));
        }
    }

    // ---- Blocking cells are owned cells.

    @Test
    void blockingCellsAreOwnedCellsTheBlockGuardDefendsAgainstEveryForce() throws Exception {
        try (Harness h = new Harness(mixed(LAMP))) {
            PlayerMock player = player(h.stack(2), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            Block owned = block(at(2, 64, 2));
            Block upper = block(at(2, 65, 2));
            Block vanilla = solid(6, 64, 2, Material.BARRIER);
            Block piston = solid(2, 64, 6, Material.PISTON);
            assertEquals(Material.BARRIER, owned.getType());
            PlayerMock creative = player(null, 0);
            creative.setGameMode(GameMode.CREATIVE);

            for (Block cell : List.of(owned, vanilla)) {
                boolean expected = cell == owned;
                String at = expected ? "owned" : "vanilla";
                assertEquals(expected, call(new BlockBreakEvent(cell, creative)).isCancelled(), at + " break");
                assertEquals(expected, call(new BlockPlaceEvent(cell, cell.getState(), vanilla, new ItemStack(Material.DIRT), creative, true,
                    EquipmentSlot.HAND)).isCancelled(), at + " placement");
                assertEquals(expected, call(new BlockBurnEvent(cell, null)).isCancelled(), at);
                assertEquals(expected, call(new BlockIgniteEvent(cell, BlockIgniteEvent.IgniteCause.LAVA, (Entity) null)).isCancelled(), at);
                assertEquals(expected, call(new BlockSpreadEvent(cell, vanilla, cell.getState())).isCancelled(), at);
                assertEquals(expected, call(new BlockFormEvent(cell, cell.getState())).isCancelled(), at);
                assertEquals(expected, call(new BlockFadeEvent(cell, cell.getState())).isCancelled(), at);
                assertEquals(expected, call(new BlockGrowEvent(cell, cell.getState())).isCancelled(), at);
                assertEquals(expected, call(new SpongeAbsorbEvent(cell, new ArrayList<>())).isCancelled(), at);
                assertEquals(expected, call(new EntityChangeBlockEvent(creative, cell, Material.AIR.createBlockData())).isCancelled(), at);
                assertEquals(expected, call(new BlockFromToEvent(cell.getRelative(BlockFace.NORTH), cell)).isCancelled(), at + " fluid");
                assertEquals(expected, call(new BlockPistonExtendEvent(piston, List.of(cell), BlockFace.EAST)).isCancelled(), at + " piston");
                assertEquals(expected, call(new BlockPistonRetractEvent(piston, List.of(cell), BlockFace.WEST)).isCancelled(), at + " piston");
                assertEquals(expected, call(new PlayerBucketEmptyEvent(creative, cell, cell, BlockFace.UP, Material.WATER_BUCKET,
                    new ItemStack(Material.WATER_BUCKET), EquipmentSlot.HAND)).isCancelled(), at + " bucket");
                Block dispenser = solid(cell.getX(), cell.getY(), cell.getZ() + 1, Material.DISPENSER);
                assertEquals(expected, call(new BlockDispenseEvent(dispenser, new ItemStack(Material.WATER_BUCKET), new Vector())).isCancelled(),
                    at + " dispenser");
                dispenser.setType(Material.AIR);
                assertEquals(expected ? 0 : 15, call(new BlockRedstoneEvent(cell, 0, 15)).getNewCurrent(), at + " redstone");
            }
            // Explosions, structures and bone meal leave the owned cell out and keep every other block.
            assertEquals(List.of(vanilla), call(new EntityExplodeEvent(creative, owned.getLocation(),
                new ArrayList<>(List.of(owned, vanilla)), 4, ExplosionResult.DESTROY)).blockList());
            assertEquals(List.of(vanilla), call(new BlockExplodeEvent(vanilla, vanilla.getState(),
                new ArrayList<>(List.of(vanilla, owned)), 4, ExplosionResult.DESTROY)).blockList());
            assertEquals(Set.of(ContentBlockRuntime.position(vanilla)), positions(call(new StructureGrowEvent(owned.getLocation(),
                TreeType.TREE, true, creative, states(owned, vanilla))).getBlocks()));
            BlockFertilizeEvent boneMeal = call(new BlockFertilizeEvent(solid(2, 64, 3, Material.MOSS_BLOCK), creative, states(owned, vanilla)));
            assertEquals(Set.of(ContentBlockRuntime.position(vanilla)), positions(boneMeal.getBlocks()));

            // The upper cell holds only the hitbox: vanilla may build there, but no custom block or furniture takes it.
            assertFalse(call(new BlockPlaceEvent(upper, upper.getState(), owned, new ItemStack(Material.DIRT), creative, true,
                EquipmentSlot.HAND)).isCancelled());
            PlayerMock builder = player(h.stack(MARBLE, 2), 0);
            click(builder, owned, BlockFace.UP);
            h.settle();
            assertEquals(Material.AIR, upper.getType(), "a custom block is never placed into a furniture cell");
            assertEquals(2, amount(builder));

            assertEquals(Material.BARRIER, owned.getType());
            assertEquals(ContentFurnitureInstance.Status.COMMITTED, h.furniture.at(at(2, 64, 2)).orElseThrow().status());
        }
    }

    @Test
    void furnitureListensToNoPhysicsAndDecidesOnlyAtHighest() {
        for (Method method : BukkitContentFurnitureListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler == null) continue;
            Class<?> event = method.getParameterTypes()[0];
            assertFalse(BlockPhysicsEvent.class.isAssignableFrom(event), method.getName());
            if (handler.priority() == EventPriority.MONITOR) {
                // Loads, and whether an interaction admitted at HIGHEST still stands (read, never changed).
                assertTrue(event.getSimpleName().startsWith("Chunk") || event.getSimpleName().startsWith("Entities")
                    || event == PlayerInteractEvent.class || event == org.bukkit.event.player.PlayerInteractEntityEvent.class,
                    "MONITOR only observes loads and admitted interactions: " + method.getName());
            } else {
                assertEquals(EventPriority.HIGHEST, handler.priority(), method.getName());
            }
        }
    }

    // ---- Ceilings, the journal and restart.

    @Test
    void admissionIsRefusedWithTheItemKeptOnceTheCeilingsAreReached() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            for (int x = 0; x < 16; x++) for (int z = 0; z < 16; z++) solid(x, 63, z, Material.STONE);
            List<PlayerMock> players = new ArrayList<>();
            for (int index = 0; index < 4; index++) players.add(player(h.stack(64), 0));
            int reserved = 0;
            for (int x = 0; x < 16; x++) {
                for (int z = 0; z < 16; z++) {
                    PlayerMock player = players.get(reserved / 64);
                    assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, world.getBlockAt(x, 63, z), BlockFace.UP));
                    reserved++;
                }
            }
            assertEquals(ContentFurnitureRuntime.MAX_PENDING_OPERATIONS, h.furniture.health().pending());
            PlayerMock late = player(h.stack(2), 0);
            assertEquals(ContentFurnitureRuntime.Placement.CAPACITY, place(h, late, solid(3, 69, 3, Material.STONE), BlockFace.UP));
            // The 256 commits share the budget's 32 changes a tick; all land.
            for (int tick = 0; tick < 40 && h.furniture.health().pending() > 0; tick++) h.tick();
            assertEquals(ContentFurnitureRuntime.MAX_PENDING_OPERATIONS, h.furniture.health().cached());
            // A chair's commit weighs its two entities: at most sixteen commits, 32 changes, in any tick.
            List<Integer> perTick = new ArrayList<>();
            for (ContentBlockBudget.TickReport report : h.blocks.budget().reports()) {
                assertTrue(report.changes() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK, report.toString());
                if (report.lane(ContentBlockBudget.Kind.FURNITURE).units() > 0) perTick.add(report.lane(ContentBlockBudget.Kind.FURNITURE).units());
            }
            System.out.println("Furniture commits per tick: " + perTick);
            // Sixteen fit the change ceiling; MockBukkit's real clock may end a tick earlier at the 2 ms target.
            assertTrue(perTick.stream().allMatch(units -> units >= 1 && units <= 16), perTick.toString());
            assertEquals(ContentFurnitureRuntime.MAX_PENDING_OPERATIONS, perTick.stream().mapToInt(Integer::intValue).sum());
            assertEquals(2, amount(late));
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, late, world.getBlockAt(3, 69, 3), BlockFace.UP));
        }

        // 4,096 cached instances: a chunk's journal holding that many fills the cache.
        Path full = root.resolve("full");
        FileContentFurnitureJournal writer = new FileContentFurnitureJournal(full.resolve("furniture"), Runnable::run, LOGGER, () -> {});
        writer.start().join();
        List<ContentFurnitureInstance> records = new ArrayList<>();
        for (int x = 0; x < 16; x++) for (int y = 100; y < 116; y++) for (int z = 0; z < 16; z++) {
            BlockPosition anchor = at(x, y, z);
            records.add(new ContentFurnitureInstance(UUID.randomUUID(), KEY, anchor, 0, "b".repeat(64), 0, List.of(UUID.randomUUID()),
                List.of(anchor), List.of(), ContentFurnitureInstance.Status.COMMITTED));
        }
        writer.write(new ContentBlockInstance.Chunk(world.getUID(), 0, 0), records).join();
        writer.retire().join();
        try (Harness h = new Harness(plan(CHAIR), full)) {
            assertEquals(ContentFurnitureRuntime.MAX_CACHED_INSTANCES, h.furniture.health().cached());
            PlayerMock player = player(h.stack(3), 0);
            assertEquals(ContentFurnitureRuntime.Placement.CAPACITY, place(h, player, solid(20, 63, 4, Material.STONE), BlockFace.UP));
            h.settle();
            assertEquals(3, amount(player));
        }
    }

    @Test
    void aGracefulRestartKeepsInstancesAndTheirEntitiesAndForgetsWhatNeverReachedTheWorld() throws Exception {
        ContentFurnitureInstance table;
        try (Harness first = new Harness(plan(TABLE))) {
            PlayerMock player = player(first.stack(4), 180);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            first.settle();
            table = first.furniture.at(at(2, 64, 2)).orElseThrow();
            // A reservation still pending when the server stops never reached the world: released, the Item kept.
            click(player, solid(6, 63, 2, Material.STONE), BlockFace.UP);
            first.stop();
            assertEquals(3, amount(player));
        }
        try (Harness second = new Harness(plan(TABLE))) {
            ContentFurnitureInstance restored = second.furniture.at(at(2, 64, 2)).orElseThrow();
            assertEquals(table, restored, "the same record, the same entities");
            assertTrue(second.furniture.at(at(6, 64, 2)).isEmpty());
            assertTrue(restored.entities().stream().allMatch(id -> world.getEntity(id).isValid()));
            PlayerMock creative = player(null, 0);
            creative.setGameMode(GameMode.CREATIVE);
            assertTrue(call(new BlockBreakEvent(block(at(3, 64, 2)), creative)).isCancelled(), "still an owned cell");

            PlayerMock player = player(null, 0);
            attack(player, world.getEntity(restored.entities().get(1)));
            second.tick();
            assertTrue(second.furniture.at(at(2, 64, 2)).isEmpty());
            assertEquals(1, world.getEntitiesByClass(Item.class).size());
            assertTrue(restored.entities().stream().noneMatch(id -> world.getEntity(id) != null && world.getEntity(id).isValid()));
        }
    }

    @Test
    void aJournalThatCannotWriteRefusesPlacementInItsChunkWithTheItemKept() throws Exception {
        try (Harness h = new Harness(plan(CHAIR))) {
            h.journal.beforeWrite(chunk -> { throw new UncheckedIOException(new IOException("disk full")); });
            PlayerMock player = player(h.stack(3), 0);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            h.settle();
            assertEquals(List.of(ContentFurnitureRuntime.Resolution.FAILED), h.resolutions);
            assertEquals("failing", h.furniture.health().state());
            assertEquals(1, h.furniture.health().failing());
            assertEquals(ContentFurnitureRuntime.Placement.UNAVAILABLE, place(h, player, solid(4, 63, 2, Material.STONE), BlockFace.UP));
            assertTrue(displays().isEmpty());
            assertEquals(3, amount(player));

            // Once a write lands again (the server's retry timer), the chunk takes placements again.
            h.journal.beforeWrite(chunk -> {});
            for (int tick = 0; tick < 25; tick++) h.tick();
            assertEquals("ready", h.furniture.health().state());
            assertEquals(ContentFurnitureRuntime.Placement.RESERVED, place(h, player, world.getBlockAt(4, 63, 2), BlockFace.UP));
            h.settle();
            assertEquals(2, amount(player));
        }
    }

    // ---- Fixtures.

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentFurnitureProfileContractTest.furnitureItem(config));
    }

    /** The furniture Item beside a custom block Item, {@link #MARBLE}, in one plan. */
    private static ContentPlan mixed(String config) throws Exception {
        return ContentRuntimeFixture.parse(List.of(
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.furnitureItem(config)),
            ContentRuntimeFixture.resource(ContentFurnitureProfileContractTest.item(MARBLE,
                "[{\"id\":\"theatron:block\",\"version\":1,\"config\":" + ContentBlockProfileContractTest.STONE + "}]"))));
    }

    /** Both runtimes, their journals on a queue of disk work and later ticks on the server's scheduler. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal blockJournal;
        final ContentBlockRuntime blocks;
        final FileContentFurnitureJournal journal;
        final ContentFurnitureRuntime furniture;
        final List<Listener> listeners = new ArrayList<>();
        final List<ContentFurnitureRuntime.Resolution> resolutions = new ArrayList<>();
        private boolean stopped;

        Harness(ContentPlan plan) { this(plan, root); }

        Harness(ContentPlan plan, Path directory) { this(plan, directory, true); }

        /** {@code startFurniture} false: the block runtime starts and settles; the test starts furniture itself. */
        Harness(ContentPlan plan, Path directory, boolean startFurniture) {
            active = new ActiveContentRuntime(items, plan);
            blockJournal = new FileContentBlockJournal(directory.resolve("blocks"), io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, blockJournal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            journal = new FileContentFurnitureJournal(directory.resolve("furniture"), io, LOGGER, () -> {});
            furniture = new ContentFurnitureRuntime(active, items, journal, blocks, main, LOGGER);
            blocks.share(furniture);
            furniture.onResolved((instance, resolution) -> resolutions.add(resolution));
            listeners.add(new BukkitContentBlockListener(blocks));
            listeners.add(new BukkitContentFurnitureListener(furniture));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, plugin));
            blocks.start();
            settle();
            if (startFurniture) {
                furniture.start();
                settle();
            }
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        /** One server tick, then whatever it handed to disk and back. */
        void tick() {
            server.getScheduler().performOneTick();
            settle();
        }

        ItemStack stack(int amount) { return stack(KEY, amount); }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        ContentFurnitureProfile profile() { return active.snapshot().capability(KEY, ContentFurnitureProfile.class).orElseThrow(); }

        /** A graceful stop, in Content's order: furniture, then blocks, then both journals drained. */
        void stop() {
            if (stopped) return;
            stopped = true;
            listeners.forEach(HandlerList::unregisterAll);
            furniture.close();
            blocks.close();
            journal.retire();
            blockJournal.retire();
            io.runAll();
        }

        @Override public void close() { stop(); }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /** Hops back from disk in a queue; later work runs on the server's own scheduler. */
    private final class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskLater(plugin, task, delayTicks);
            return scheduled::cancel;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            var scheduled = server.getScheduler().runTaskTimer(plugin, task, delayTicks, periodTicks);
            return scheduled::cancel;
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    private ContentFurnitureRuntime.Placement place(Harness h, Player player, Block clicked, BlockFace face) {
        return h.furniture.place(player, EquipmentSlot.HAND, player.getInventory().getItemInMainHand(), clicked, face);
    }

    private PlayerMock player(ItemStack held, float yaw) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 8.5, 100, 8.5, yaw, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND));
    }

    private PlayerInteractEvent leftClick(Player player, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked,
            BlockFace.UP, EquipmentSlot.HAND));
    }

    private static List<BlockPosition> breakPositions(List<BlockBreakEvent> breaks) {
        return breaks.stream().map(event -> ContentBlockRuntime.position(event.getBlock())).toList();
    }

    private static String plain(net.kyori.adventure.text.Component message) {
        return message == null ? "" : PlainTextComponentSerializer.plainText().serialize(message);
    }

    private static JsonObject recordOrNull(JsonObject journal, UUID instanceId) {
        for (var entry : journal.getAsJsonArray("records")) {
            if (entry.getAsJsonObject().get("instanceId").getAsString().equals(instanceId.toString())) return entry.getAsJsonObject();
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private EntityDamageByEntityEvent attack(Player player, Entity target) {
        return call(new EntityDamageByEntityEvent(player, target, EntityDamageEvent.DamageCause.ENTITY_ATTACK, 1));
    }

    /** A real event through the plugin manager, as Paper raises it; every registered listener sees it. */
    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    /** Every event of {@code type} still standing once every plugin decided. */
    private <E extends Event & org.bukkit.event.Cancellable> List<E> audit(Class<E> type) {
        List<E> seen = new ArrayList<>();
        Listener listener = new Listener() {};
        server.getPluginManager().registerEvent(type, listener, EventPriority.MONITOR, (ignored, event) -> {
            if (type.isInstance(event) && !type.cast(event).isCancelled()) seen.add(type.cast(event));
        }, plugin);
        return seen;
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private BlockPosition at(int x, int y, int z) { return new BlockPosition(world.getUID(), x, y, z); }

    private Block block(BlockPosition position) { return world.getBlockAt(position.x(), position.y(), position.z()); }

    private List<ItemDisplay> displays() {
        return world.getEntitiesByClass(ItemDisplay.class).stream().filter(Entity::isValid).map(ItemDisplay.class::cast).toList();
    }

    private List<Interaction> hitboxes() {
        return world.getEntitiesByClass(Interaction.class).stream().filter(Entity::isValid).map(Interaction.class::cast).toList();
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    private static Set<BlockPosition> positions(List<BlockState> states) {
        return Set.copyOf(states.stream().map(state -> ContentBlockRuntime.position(state.getBlock())).toList());
    }

    private static List<BlockState> states(Block... blocks) {
        List<BlockState> states = new ArrayList<>();
        for (Block block : blocks) states.add(block.getState());
        return states;
    }

    private static JsonObject journal(Harness h, BlockPosition anchor) throws Exception {
        Path file = h.journal.file(ContentBlockInstance.Chunk.of(anchor));
        return Files.exists(file) ? JsonParser.parseString(Files.readString(file)).getAsJsonObject() : null;
    }

    private static JsonObject record(JsonObject journal) {
        return journal.getAsJsonArray("records").get(0).getAsJsonObject();
    }

    private static JsonObject record(JsonObject journal, UUID instanceId) {
        for (var entry : journal.getAsJsonArray("records")) {
            if (entry.getAsJsonObject().get("instanceId").getAsString().equals(instanceId.toString())) return entry.getAsJsonObject();
        }
        throw new AssertionError("no record of " + instanceId);
    }
}
