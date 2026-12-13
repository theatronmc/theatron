package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ContentPlacementPreflight;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.ExplosionResult;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.TreeType;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFertilizeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockGrowEvent;
import org.bukkit.event.block.BlockIgniteEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockSpreadEvent;
import org.bukkit.event.block.SpongeAbsorbEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.event.world.ChunkUnloadEvent;
import org.bukkit.event.world.StructureGrowEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * Ticket 134.01 on actual world cells: reservation, scheduled commit through a real BlockPlaceEvent, the journal,
 * the owned-cell guard, chunk-scoped loading and restart. Disk and the later tick are queues the test drives, so no
 * future is ever waited on.
 */
final class ContentBlockRuntimeTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final String STONE = ContentBlockProfileContractTest.STONE;
    private static final Logger LOGGER = Logger.getLogger("content-block-runtime-test");

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlocks");
        world = server.addSimpleWorld("blocks");
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void reservesWithoutWaitingThenCommitsOnALaterTickThroughOneRealPlacement() throws Exception {
        try (Harness blocks = new Harness(plan(STONE)); FlowObserver flow = new FlowObserver()) {
            Block support = solid(2, 63, 2, Material.STONE);
            Block target = world.getBlockAt(2, 64, 2);
            PlayerMock player = player(blocks.stack(5));
            List<BlockPlaceEvent> placements = audit();
            List<String> itemPlaces = new ArrayList<>();
            var observations = new ItemExtensionRuntime(blocks.active, org.bukkit.Bukkit::isPrimaryThread, () -> 0,
                error -> fail(error));
            observations.subscribe(ItemEventsContract.Kind.PLACE, new RuntimeResourceReference("theatron:item", KEY),
                occurrence -> itemPlaces.add(occurrence.kind().name()));
            server.getPluginManager().registerEvents(observations, plugin);
            try {
                PlayerInteractEvent click = click(player, support, BlockFace.UP);

                // The event only reserved: its native use is cancelled, and nothing has touched the world or the disk.
                assertEquals(Event.Result.DENY, click.useItemInHand());
                assertEquals(Event.Result.DENY, click.useInteractedBlock());
                assertEquals(Material.AIR, target.getType());
                assertEquals(5, amount(player));
                assertNull(journal(blocks, target));
                assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(target)));

                blocks.io.runAll();
                JsonObject pending = journal(blocks, target);
                assertEquals(FileContentBlockJournal.SCHEMA_VERSION, pending.get("schemaVersion").getAsInt());
                assertEquals("pending", record(pending, 0).get("status").getAsString());
                assertEquals(Material.AIR, target.getType(), "pending is written before the world changes");
                assertTrue(placements.isEmpty());

                blocks.main.runAll();
                assertEquals(Material.STONE, target.getType());
                assertEquals(4, amount(player));
                assertEquals(1, placements.size());
                assertFalse(placements.get(0) instanceof ContentPlacementPreflight);
                assertEquals(1, flow.places.size());
                assertEquals("minecraft:stone", flow.places.get(0).blockKey());
                assertEquals(position(target), flow.places.get(0).position());
                assertEquals(List.of("PLACE"), itemPlaces);

                blocks.settle();
                assertEquals("committed", record(journal(blocks, target), 0).get("status").getAsString());
                ContentBlockInstance instance = blocks.blocks.at(position(target)).orElseThrow();
                assertEquals(KEY, instance.itemKey());
                assertEquals(blocks.profile().revision(), instance.profileRevision());
                assertEquals(0, instance.stateRevision());
                assertEquals("minecraft:stone", instance.fingerprint());
                assertEquals(position(target), instance.root());
                assertEquals(ContentBlockInstance.Status.COMMITTED, instance.status());
                assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0), blocks.blocks.health());
                assertEquals(List.of(ContentBlockRuntime.Resolution.COMMITTED), blocks.resolutions);
            } finally {
                HandlerList.unregisterAll(observations);
                observations.close();
            }
        }
    }

    @Test
    void creativePlacementConsumesNothing() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            Block support = solid(2, 63, 2, Material.STONE);
            PlayerMock player = player(blocks.stack(3));
            player.setGameMode(GameMode.CREATIVE);

            click(player, support, BlockFace.UP);
            blocks.settle();

            assertEquals(Material.STONE, world.getBlockAt(2, 64, 2).getType());
            assertEquals(3, amount(player));
        }
    }

    @Test
    void protectionDenialLeavesTheItemTheWorldAndTheJournalUnchanged() throws Exception {
        try (Harness blocks = new Harness(plan(STONE)); FlowObserver flow = new FlowObserver()) {
            Block first = solid(2, 63, 2, Material.STONE);
            Block second = solid(3, 63, 2, Material.STONE);
            PlayerMock player = player(blocks.stack(5));
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH)
                public void deny(BlockPlaceEvent event) { event.setCancelled(true); }
            };

            server.getPluginManager().registerEvents(protection, plugin);
            click(player, first, BlockFace.UP);
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            assertEquals(5, amount(player));
            assertNull(journal(blocks, first), "a released reservation leaves no file behind");
            assertTrue(blocks.blocks.at(position(world.getBlockAt(2, 64, 2))).isEmpty());
            assertTrue(flow.places.isEmpty(), "a denied placement is never observed");
            assertEquals(List.of(ContentBlockRuntime.Resolution.DENIED), blocks.resolutions);

            HandlerList.unregisterAll(protection);
            click(player, first, BlockFace.UP);
            blocks.settle();
            String committed = Files.readString(blocks.journal.file(chunk(first)), StandardCharsets.UTF_8);

            server.getPluginManager().registerEvents(protection, plugin);
            click(player, second, BlockFace.UP);
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(3, 64, 2).getType());
            assertEquals(4, amount(player));
            assertEquals(committed, Files.readString(blocks.journal.file(chunk(first)), StandardCharsets.UTF_8));
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0), blocks.blocks.health());
            HandlerList.unregisterAll(protection);
        }
    }

    @Test
    void everyStaleCommitReleasesTheReservationWithoutConsumingAnything() throws Exception {
        WorldMock elsewhere = server.addSimpleWorld("elsewhere");
        Map<String, Consumer<Scene>> changes = new LinkedHashMap<>();
        changes.put("generation", scene -> scene.blocks().active.activate(scene.blocks().active.snapshot()));
        changes.put("slot", scene -> scene.player().getInventory().setHeldItemSlot(1));
        changes.put("count", scene -> scene.player().getInventory().setItemInMainHand(null));
        changes.put("other stack", scene -> scene.player().getInventory().setItemInMainHand(new ItemStack(Material.PAPER, 5)));
        changes.put("target filled", scene -> scene.target().setType(Material.DIRT));
        changes.put("support gone", scene -> scene.support().setType(Material.AIR));
        changes.put("world", scene -> scene.player().teleport(new Location(elsewhere, 0.5, 5, 0.5)));
        changes.put("chunk unloaded", scene -> world.unloadChunk(0, 0));
        changes.put("offline", scene -> scene.player().disconnect());
        for (var change : changes.entrySet()) {
            world.loadChunk(0, 0);
            try (Harness blocks = new Harness(plan(STONE))) {
                Block support = solid(2, 63, 2, Material.STONE);
                Block target = world.getBlockAt(2, 64, 2);
                target.setType(Material.AIR);
                PlayerMock player = player(blocks.stack(5));
                assertEquals(Event.Result.DENY, click(player, support, BlockFace.UP).useInteractedBlock(), change.getKey());
                blocks.io.runAll();

                change.getValue().accept(new Scene(blocks, player, support, target));
                ItemStack held = player.getInventory().getItemInMainHand().clone();
                blocks.settle();

                assertEquals(change.getKey().equals("target filled") ? Material.DIRT : Material.AIR, target.getType(), change.getKey());
                if (!change.getKey().equals("offline")) {
                    assertEquals(held, player.getInventory().getItemInMainHand(), change.getKey());
                    if (change.getKey().equals("slot")) assertEquals(5, player.getInventory().getItem(0).getAmount());
                }
                assertNull(journal(blocks, target), change.getKey());
                assertEquals(List.of(ContentBlockRuntime.Resolution.STALE), blocks.resolutions, change.getKey());
                assertTrue(blocks.blocks.at(position(target)).isEmpty(), change.getKey());
            }
        }
    }

    @Test
    void twoPlayersRacingForOneCellMakeOneInstanceAndOneConsumption() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            Block below = solid(2, 63, 2, Material.STONE);
            Block beside = solid(3, 64, 2, Material.STONE);
            PlayerMock first = player(blocks.stack(3));
            PlayerMock second = player(blocks.stack(3));
            List<BlockPlaceEvent> placements = audit();

            click(first, below, BlockFace.UP);
            PlayerInteractEvent late = click(second, beside, BlockFace.WEST);
            blocks.settle();

            assertEquals(Material.STONE, world.getBlockAt(2, 64, 2).getType());
            assertEquals(2, amount(first));
            assertEquals(3, amount(second));
            assertEquals(Event.Result.DENY, late.useItemInHand(), "the loser's carrier never places natively");
            assertNotEquals(Event.Result.DENY, late.useInteractedBlock());
            assertEquals(1, placements.size());
            assertEquals(1, blocks.blocks.health().cached());
            assertEquals(List.of(ContentBlockRuntime.Resolution.COMMITTED), blocks.resolutions);
        }
    }

    @Test
    void placementNeverOverwritesABlockLeavesTheWorldHeightOrLoadsAChunk() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            Block support = solid(2, 63, 2, Material.STONE);
            solid(2, 64, 2, Material.DIRT);
            Block edge = solid(15, 63, 5, Material.STONE);
            Block top = solid(4, world.getMaxHeight() - 1, 4, Material.STONE);

            assertEquals(Event.Result.DENY, click(player, support, BlockFace.UP).useItemInHand());
            assertEquals(Event.Result.DENY, click(player, edge, BlockFace.EAST).useItemInHand());
            assertEquals(Event.Result.DENY, click(player, top, BlockFace.UP).useItemInHand());
            blocks.settle();

            assertEquals(Material.DIRT, world.getBlockAt(2, 64, 2).getType());
            assertFalse(world.isChunkLoaded(1, 0), "placement never loads a chunk");
            assertEquals(5, amount(player));
            assertTrue(blocks.resolutions.isEmpty(), "nothing was ever reserved");
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    @Test
    void aVanillaBlockOfTheSameMaterialIsNotAnInstanceAndNeighboursStayVanilla() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            Block support = solid(2, 63, 2, Material.STONE);
            Block target = world.getBlockAt(2, 64, 2);
            solid(3, 64, 2, Material.DIRT);
            solid(1, 64, 2, Material.OAK_PLANKS);
            solid(2, 65, 2, Material.GRAVEL);
            Map<BlockFace, Material> before = neighbours(target);

            click(player, support, BlockFace.UP);
            blocks.settle();
            assertEquals(before, neighbours(target), "only the owned cell changed");

            Block vanilla = solid(5, 64, 5, Material.STONE);
            BlockPlaceEvent placed = new BlockPlaceEvent(vanilla, vanilla.getState(), world.getBlockAt(5, 63, 5),
                new ItemStack(Material.STONE), player, true, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(placed);
            assertFalse(placed.isCancelled());
            assertTrue(blocks.blocks.at(position(vanilla)).isEmpty());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(vanilla)));
            assertFalse(breakBlock(vanilla, player).isCancelled(), "a vanilla stone breaks as vanilla");
            // Breaking the custom stone follows its break rules (ContentBlockBreakTest); every other change is guarded.
            assertTrue(call(new BlockFadeEvent(target, target.getState())).isCancelled(), "the custom stone is guarded");
            assertFalse(call(new BlockFadeEvent(vanilla, vanilla.getState())).isCancelled());
        }
    }

    @Test
    void theOwnedCellGuardDeniesEveryChangeToThatCellOnlyThroughRealEvents() throws Exception {
        // blastResistant: true (Sprint 134 Ticket 09; false is now the default) keeps this generic guard test's explosion
        // rows consistent with every other row here: the owned cell is left out of the list, refused like the rest.
        // The default (an explosion destroys the cell) is ContentBlockPhysicsTest's, not this guard's, to prove.
        try (Harness blocks = new Harness(plan(ContentBlockProfileContractTest.withPhysics(STONE, "\"blastResistant\":false", "\"blastResistant\":true")))) {
            PlayerMock player = player(blocks.stack(5));
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            Block owned = world.getBlockAt(2, 64, 2);
            Block vanilla = solid(3, 64, 2, Material.DIRT);
            Block piston = solid(1, 64, 6, Material.PISTON);

            // Breaking has had a policy of its own since Ticket 03 (ContentBlockBreakTest).
            assertFalse(breakBlock(vanilla, player).isCancelled());
            PlayerInteractEvent use = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, owned, BlockFace.UP, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(use);
            assertEquals(Event.Result.DENY, use.useInteractedBlock());
            PlayerInteractEvent vanillaUse = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, vanilla, BlockFace.UP, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(vanillaUse);
            assertNotEquals(Event.Result.DENY, vanillaUse.useInteractedBlock());
            assertTrue(call(new BlockPlaceEvent(owned, owned.getState(), vanilla, new ItemStack(Material.DIRT), player, true,
                EquipmentSlot.HAND)).isCancelled());

            for (Block block : List.of(owned, vanilla)) {
                boolean expected = block == owned;
                String at = expected ? "owned" : "vanilla";
                assertEquals(expected, call(new BlockBurnEvent(block, null)).isCancelled(), at);
                assertEquals(expected, call(new BlockIgniteEvent(block, BlockIgniteEvent.IgniteCause.LAVA, (Entity) null)).isCancelled(), at);
                assertEquals(expected, call(new BlockSpreadEvent(block, vanilla, block.getState())).isCancelled(), at);
                assertEquals(expected, call(new BlockFormEvent(block, block.getState())).isCancelled(), at);
                assertEquals(expected, call(new BlockFadeEvent(block, block.getState())).isCancelled(), at);
                assertEquals(expected, call(new BlockGrowEvent(block, block.getState())).isCancelled(), at);
                assertEquals(expected, call(new SpongeAbsorbEvent(block, new ArrayList<>())).isCancelled(), at);
                assertEquals(expected, call(new EntityChangeBlockEvent(player, block, Material.AIR.createBlockData())).isCancelled(), at);
                assertEquals(expected, call(new BlockFromToEvent(block.getRelative(BlockFace.UP), block)).isCancelled(), at);
                assertEquals(expected, call(new BlockPistonExtendEvent(piston, List.of(block), BlockFace.EAST)).isCancelled(), at);
                assertEquals(expected, call(new BlockPistonRetractEvent(piston, List.of(block), BlockFace.WEST)).isCancelled(), at);
            }
            // Explosions, structures and bone meal leave the owned cell out and keep every other block.
            assertEquals(List.of(vanilla), call(new EntityExplodeEvent(player, owned.getLocation(),
                new ArrayList<>(List.of(owned, vanilla)), 4, ExplosionResult.DESTROY)).blockList());
            assertEquals(List.of(vanilla), call(new BlockExplodeEvent(vanilla, vanilla.getState(),
                new ArrayList<>(List.of(vanilla, owned)), 4, ExplosionResult.DESTROY)).blockList());
            assertEquals(List.of(position(vanilla)), positions(call(new StructureGrowEvent(owned.getLocation(), TreeType.TREE, true,
                player, states(owned, vanilla))).getBlocks()));
            // Bone meal on moss beside the owned stone would turn it to moss: Paper captures the changes and raises this.
            BlockFertilizeEvent boneMeal = call(new BlockFertilizeEvent(solid(2, 64, 3, Material.MOSS_BLOCK), player,
                states(owned, vanilla)));
            assertFalse(boneMeal.isCancelled(), "the rest of the bone meal still applies");
            assertEquals(List.of(position(vanilla)), positions(boneMeal.getBlocks()));

            assertEquals(Material.STONE, owned.getType());
            assertEquals(1, blocks.blocks.health().cached(), "no orphan record and no ownerless block");
        }
    }

    @Test
    void itemsAreUsedAsAlwaysWhileAimingAtAnOwnedCellButTheCellItselfIsNeverUsed() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            Block owned = world.getBlockAt(2, 64, 2);
            Block vanilla = solid(3, 64, 2, Material.STONE);

            // Eating, drinking, drawing a bow or holding a tool while aiming at an owned cell is never refused (user decision
            // 2026-09-11, as the reference): only the cell's own use is. A hoe, whose tilling raises no event, finds no
            // tillable backing to change.
            for (Material held : List.of(Material.BREAD, Material.POTION, Material.BOW, Material.DIAMOND_HOE, Material.BONE_MEAL,
                    Material.HONEYCOMB, Material.IRON_SHOVEL, Material.FLINT_AND_STEEL, Material.COBBLESTONE)) {
                PlayerInteractEvent aimed = use(player, new ItemStack(held), owned);
                assertNotEquals(Event.Result.DENY, aimed.useItemInHand(), held.name());
                assertEquals(Event.Result.DENY, aimed.useInteractedBlock(), held.name());
                PlayerInteractEvent elsewhere = use(player, new ItemStack(held), vanilla);
                assertNotEquals(Event.Result.DENY, elsewhere.useItemInHand(), held.name() + " on vanilla");
                assertNotEquals(Event.Result.DENY, elsewhere.useInteractedBlock(), held.name() + " on vanilla");
            }
            assertNotEquals(Event.Result.DENY, use(player, null, owned).useItemInHand());
            // What those items would change on the owned cell is still denied, through the events Paper raises for them:
            // a shovel's path or an axe's strip, and bone meal.
            assertTrue(call(new EntityChangeBlockEvent(player, owned, Material.DIRT_PATH.createBlockData())).isCancelled());
            assertTrue(call(new BlockFertilizeEvent(owned, player, states(owned))).getBlocks().isEmpty());
            // A block Item still places beside it.
            assertEquals(Event.Result.DENY, click(player, owned, BlockFace.UP).useInteractedBlock());
            blocks.settle();
            assertEquals(Material.STONE, world.getBlockAt(2, 65, 2).getType());
            assertEquals(Material.STONE, owned.getType());
            assertEquals(2, blocks.blocks.health().cached());
        }
    }

    /**
     * Ticket 12's fix (the user's 2026-09-11 decision, applied as for an unlisted journal): a chunk whose journal file could
     * not be read guards only its cells of an active backing material; every other cell there is vanilla. The evidence stays,
     * nothing is placed into the chunk, and the health says the chunk runs narrowed, across a restart too.
     */
    @Test
    void aQuarantinedChunkGuardsOnlyActiveBackingMaterialsAcrossARestartAndIsNeverWrittenOver() throws Exception {
        world.loadChunk(1, 0);
        Path malformed = file(world, 1, 0);
        Files.createDirectories(malformed.getParent());
        Files.writeString(malformed, "{not json");
        Path sentinel = malformed.resolveSibling(malformed.getFileName() + ".quarantined");
        Block cell = world.getBlockAt(16, 64, 2);
        Block stone = solid(20, 64, 3, Material.STONE);
        Block dirt = solid(21, 64, 3, Material.DIRT);
        PlayerMock breaker = player(null);
        String narrowed = "ready (1 unreadable chunk(s) guarding active backing materials only)";
        try (Harness first = new Harness(plan(STONE))) {
            assertEquals(ContentBlockRuntime.Ownership.LOADING, first.blocks.ownership(position(cell)));
            assertEquals(narrowed, first.blocks.health().state());
            assertTrue(breakBlock(stone, breaker).isCancelled(), "a cell of an active backing material may be an instance");
            assertFalse(breakBlock(dirt, breaker).isCancelled(), "every other cell of the chunk is vanilla");
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }
        assertFalse(Files.exists(malformed), "the evidence moved to quarantine");
        assertTrue(Files.exists(sentinel));

        try (Harness second = new Harness(plan(STONE))) {
            assertEquals(ContentBlockRuntime.Ownership.LOADING, second.blocks.ownership(position(cell)), "still quarantined");
            assertEquals(new ContentBlockRuntime.Health(narrowed, 0, 0, 0, 1), second.blocks.health());
            assertTrue(second.blocks.report().quarantined().values().iterator().next().endsWith("guarding active backing materials only"));
            assertTrue(breakBlock(stone, breaker).isCancelled());
            assertTrue(call(new BlockFadeEvent(stone, stone.getState())).isCancelled());
            assertFalse(breakBlock(dirt, breaker).isCancelled());
            assertFalse(call(new BlockFadeEvent(dirt, dirt.getState())).isCancelled());
            assertFalse(call(new BlockPlaceEvent(cell, cell.getState(), dirt, new ItemStack(Material.DIRT), breaker, true,
                EquipmentSlot.HAND)).isCancelled(), "a vanilla placement into its air is vanilla");
            cell.setType(Material.AIR);

            PlayerMock player = player(second.stack(5));
            Block clicked = solid(15, 64, 2, Material.STONE);
            assertEquals(ContentBlockRuntime.Placement.UNAVAILABLE, second.blocks.place(player, EquipmentSlot.HAND,
                player.getInventory().getItemInMainHand(), clicked, BlockFace.EAST, null), "nothing is placed into it");
            PlayerInteractEvent refused = click(player, clicked, BlockFace.EAST);
            assertNotEquals(Event.Result.DENY, refused.useInteractedBlock(), "refused, not reserved");
            second.settle();
            assertFalse(Files.exists(malformed), "nothing is ever written over the evidence");
            assertTrue(Files.exists(sentinel));
            assertEquals(Material.AIR, cell.getType());
            assertEquals(5, amount(player));

            // A profile the active plan no longer holds is not known: its backing is vanilla there, as for an unlisted journal.
            second.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertFalse(breakBlock(stone, breaker).isCancelled());
        }
    }

    @Test
    void aWriteDurableAtOnceStillCommitsOnALaterTickNeverInsideTheClick() throws Exception {
        try (Harness blocks = new Harness(plan(STONE), true, new InlineMain())) {
            blocks.io.direct = true;
            PlayerMock player = player(blocks.stack(5));
            List<BlockPlaceEvent> placements = audit();
            Block target = world.getBlockAt(2, 64, 2);

            PlayerInteractEvent click = click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            assertEquals(Event.Result.DENY, click.useInteractedBlock());
            assertEquals("pending", record(journal(blocks, target), 0).get("status").getAsString(), "the disk answered at once");
            assertEquals(Material.AIR, target.getType(), "but nothing commits inside the click that queued it");
            assertTrue(placements.isEmpty());

            blocks.main.runScheduled();
            assertEquals(Material.STONE, target.getType());
            assertEquals(1, placements.size());
            assertEquals(4, amount(player));
            blocks.main.runScheduled();
            assertEquals("committed", record(journal(blocks, target), 0).get("status").getAsString());
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0), blocks.blocks.health());
        }
    }

    @Test
    void aDeferredChunkIsReadAgainOnlyOnceItsRecordsFit() throws Exception {
        for (int chunkX = 0; chunkX <= 16; chunkX++) {
            if (chunkX < 16) world.loadChunk(chunkX, 4);
            List<JsonObject> records = new ArrayList<>();
            int count = chunkX < 16 ? 256 : 300;
            for (int index = 0; index < count; index++) {
                records.add(record(world.getBlockAt(chunkX * 16 + index % 16, 64 + index / 256, 64 + (index / 16) % 16), "committed"));
            }
            writeChunk(world, chunkX, 4, records);
        }
        try (Harness blocks = new Harness(plan(STONE))) {
            List<ContentBlockInstance.Chunk> reads = new ArrayList<>();
            blocks.journal.beforeRead(reads::add);
            ContentBlockInstance.Chunk last = new ContentBlockInstance.Chunk(world.getUID(), 16, 4);
            BlockPosition cell = position(world.getBlockAt(256, 64, 64));
            world.loadChunk(16, 4);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(16, 4), false));
            blocks.settle();
            assertEquals(List.of(last), reads);
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(cell));

            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 4)));
            blocks.settle();
            assertEquals(List.of(last), reads, "256 free places cannot hold 300 records: the chunk is not read again");
            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(1, 4)));
            blocks.settle();
            assertEquals(List.of(last, last), reads);
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(cell));
            assertEquals(ContentBlockRuntime.MAX_CACHED_INSTANCES - 512 + 300, blocks.blocks.health().cached());
        }
    }

    @Test
    void guardHandlersReassertTheirDenialAndNeverSkipCancelledEvents() {
        for (Method method : BukkitContentBlockListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler == null || !method.getName().startsWith("guard")) continue;
            assertFalse(handler.ignoreCancelled(), method.getName());
            EventPriority expected = method.getName().equals("guardUse") || method.getName().equals("guardBreakFirst")
                ? EventPriority.LOWEST : EventPriority.HIGHEST;
            assertEquals(expected, handler.priority(), method.getName());
        }
    }

    /**
     * A plan without the Item that no publication decided (activated here without one landing) retires nothing (Ticket 12): the
     * instance stays owned, guarded and unbreakable. ContentBlockRetirementTest covers the landed publication.
     */
    @Test
    void aPlanNoPublicationDecidedLeavesItsInstancesOwnedGuardedAndUnplaceable() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            Block owned = world.getBlockAt(2, 64, 2);
            ContentBlockInstance instance = blocks.blocks.at(position(owned)).orElseThrow();

            blocks.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));

            assertEquals(instance, blocks.blocks.at(position(owned)).orElseThrow());
            assertTrue(breakBlock(owned, player).isCancelled());
            PlayerInteractEvent retired = click(player, solid(6, 63, 6, Material.STONE), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, retired.useItemInHand(), "not a block Item in this generation");
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(6, 64, 6).getType());
            assertEquals(4, amount(player));
        }
    }

    @Test
    void aGracefulRestartResumesIdentityAndLoadingCellsAreNeverVanilla() throws Exception {
        ContentPlan plan = plan(STONE);
        ContentBlockInstance placed;
        Block owned = world.getBlockAt(2, 64, 2);
        Block farAway = solid(40, 64, 40, Material.STONE);
        PlayerMock player;
        try (Harness first = new Harness(plan)) {
            player = player(first.stack(5));
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            first.settle();
            placed = first.blocks.at(position(owned)).orElseThrow();
            first.blocks.close();
            assertTrue(first.journal.drainForShutdown(Duration.ZERO).clean());
        }

        try (Harness second = new Harness(plan, false)) {
            // Nothing is known before the journal is listed: nothing is guessed either.
            assertEquals(ContentBlockRuntime.Ownership.LOADING, second.blocks.ownership(position(owned)));
            assertTrue(breakBlock(farAway, player).isCancelled());
            second.io.runAll();
            second.main.runAll();

            // Listed; the loaded chunk's records are still being read.
            assertEquals(ContentBlockRuntime.Ownership.LOADING, second.blocks.ownership(position(owned)));
            assertTrue(breakBlock(owned, player).isCancelled());
            PlayerInteractEvent use = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, owned, BlockFace.UP, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(use);
            assertEquals(Event.Result.DENY, use.useInteractedBlock());
            assertFalse(breakBlock(farAway, player).isCancelled(), "a chunk without records is vanilla");

            second.settle();
            assertEquals(placed, second.blocks.at(position(owned)).orElseThrow());
            assertEquals(ContentBlockRuntime.Ownership.OWNED, second.blocks.ownership(position(owned)));

            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 0)));
            assertTrue(second.blocks.at(position(owned)).isEmpty(), "unload evicts the chunk's records");
            assertEquals(ContentBlockRuntime.Ownership.LOADING, second.blocks.ownership(position(owned)));
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(0, 0), false));
            second.settle();
            assertEquals(placed, second.blocks.at(position(owned)).orElseThrow());
        }
    }

    @Test
    void anUnlistedJournalGuardsOnlyCellsOfAnActiveBackingMaterial() throws Exception {
        Block stone = solid(2, 64, 2, Material.STONE);
        Block dirt = solid(3, 64, 2, Material.DIRT);
        PlayerMock player = player(null);

        try (Harness starting = new Harness(plan(STONE), false)) {
            // Listing has not run: only a cell of an active backing material could be a custom block.
            assertEquals("starting (guarding active backing materials only)", starting.blocks.health().state());
            assertTrue(breakBlock(stone, player).isCancelled());
            assertFalse(breakBlock(dirt, player).isCancelled(), "every other block of the server is vanilla");
            assertTrue(call(new BlockFadeEvent(stone, stone.getState())).isCancelled());
            assertFalse(call(new BlockFadeEvent(dirt, dirt.getState())).isCancelled());
            // A profile the active plan no longer holds is not known: its backing is vanilla (retirement is Ticket 12).
            starting.active.activate(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH));
            assertFalse(breakBlock(stone, player).isCancelled());
        }

        // The journal's directory cannot be created, so listing fails, and the narrowed guard stays for good. (The first
        // journal finished its listing on its way out, which made the directory: it goes first.)
        Files.deleteIfExists(root.resolve("journal"));
        Files.writeString(root.resolve("journal"), "not a directory");
        List<java.util.logging.LogRecord> severe = new ArrayList<>();
        var capture = new java.util.logging.Handler() {
            @Override public void publish(java.util.logging.LogRecord record) {
                if (record.getLevel() == java.util.logging.Level.SEVERE) severe.add(record);
            }
            @Override public void flush() {}
            @Override public void close() {}
        };
        LOGGER.addHandler(capture);
        try (Harness failed = new Harness(plan(STONE))) {
            assertEquals("failed to start (guarding active backing materials only)", failed.blocks.health().state());
            assertEquals(1, severe.size());
            assertTrue(breakBlock(stone, player).isCancelled());
            assertFalse(breakBlock(dirt, player).isCancelled());
            PlayerInteractEvent stoneUse = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, stone, BlockFace.UP, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(stoneUse);
            assertEquals(Event.Result.DENY, stoneUse.useInteractedBlock());
            PlayerInteractEvent dirtUse = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, dirt, BlockFace.UP, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(dirtUse);
            assertNotEquals(Event.Result.DENY, dirtUse.useInteractedBlock());
            // Placement stays refused with the item kept: nothing could be journaled. (A stone support would itself be
            // guarded now; dirt keeps the click about placement alone.)
            player.getInventory().setItemInMainHand(failed.stack(5));
            PlayerInteractEvent click = click(player, solid(6, 63, 6, Material.DIRT), BlockFace.UP);
            assertEquals(Event.Result.DENY, click.useItemInHand());
            assertNotEquals(Event.Result.DENY, click.useInteractedBlock(), "refused, not reserved");
            failed.settle();
            assertEquals(Material.AIR, world.getBlockAt(6, 64, 6).getType());
            assertEquals(5, amount(player));
        } finally {
            LOGGER.removeHandler(capture);
        }
    }

    @Test
    void eachRewriteKeepsTheReplacedVersionAsABackup() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            Block first = solid(2, 63, 2, Material.STONE);
            click(player, first, BlockFace.UP);
            blocks.settle();
            Path file = blocks.journal.file(chunk(first));
            Path backup = file.resolveSibling(file.getFileName() + ".bak");
            assertEquals("pending", record(JsonParser.parseString(Files.readString(backup)).getAsJsonObject(), 0)
                .get("status").getAsString());

            click(player, solid(3, 63, 2, Material.STONE), BlockFace.UP);
            blocks.io.runAll();
            String beforeCommit = Files.readString(file);
            blocks.settle();

            assertEquals(beforeCommit, Files.readString(backup));
            JsonObject live = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
            assertEquals(2, live.getAsJsonArray("records").size());
            assertEquals(List.of("committed", "committed"), statuses(live));
        }
    }

    @Test
    void aJournalFileThisVersionCannotReadIsNeverGuessed() throws Exception {
        world.loadChunk(1, 0);
        Path newer = file(world, 0, 0);
        Files.createDirectories(newer.getParent());
        String future = "{\"schemaVersion\":3,\"records\":[]}";
        Files.writeString(newer, future);
        Files.writeString(file(world, 1, 0), "{not json");

        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            Block support = solid(2, 63, 2, Material.STONE);

            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(world.getBlockAt(2, 64, 2))));
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(world.getBlockAt(20, 64, 2))));
            click(player, support, BlockFace.UP);
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            assertEquals(5, amount(player));
            assertTrue(breakBlock(support, player).isCancelled());
            // Ticket 12's fix: an unreadable chunk guards only its cells of an active backing material.
            assertFalse(breakBlock(solid(3, 63, 2, Material.DIRT), player).isCancelled());
            assertEquals(future, Files.readString(newer), "a newer schema's file is left exactly where it is");
            assertFalse(Files.exists(file(world, 1, 0)), "a malformed file moves to quarantine");
            try (var quarantined = Files.list(root.resolve("quarantine"))) { assertEquals(1, quarantined.count()); }
            assertEquals(new ContentBlockRuntime.Health("ready (2 unreadable chunk(s) guarding active backing materials only)",
                0, 0, 0, 2), blocks.blocks.health());
        }
    }

    @Test
    void aPendingRecordFoundAtStartIsQuarantinedEvidenceAndNeverReplayed() throws Exception {
        Block owned = world.getBlockAt(2, 64, 2);
        writeChunk(world, 0, 0, List.of(record(owned, "pending")));

        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();

            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(owned)));
            assertEquals(Material.AIR, owned.getType(), "no block is rebuilt from a journal entry");
            assertEquals(5, amount(player));
            assertTrue(breakBlock(owned, player).isCancelled());
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 1), blocks.blocks.health());
        }
    }

    @Test
    void aFailingChunkRefusesOnlyItselfKeepsItsCellsGuardedAndRecoversOnItsRetry() throws Exception {
        world.loadChunk(1, 0);
        try (Harness blocks = new Harness(plan(STONE))) {
            int[] attempts = {0};
            boolean[] broken = {true};
            blocks.journal.beforeWrite(chunk -> {
                if (chunk.x() != 0 || !broken[0]) return;
                attempts[0]++;
                throw new IllegalStateException("disk full");
            });
            PlayerMock player = player(blocks.stack(5));
            Block target = world.getBlockAt(2, 64, 2);

            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();

            assertEquals(Material.AIR, target.getType());
            assertEquals(5, amount(player));
            assertEquals(List.of(ContentBlockRuntime.Resolution.FAILED), blocks.resolutions);
            assertEquals(2 * FileContentBlockJournal.AUTOMATIC_WRITE_ATTEMPTS, attempts[0],
                "the reservation and its release each spend their bounded attempts, without pausing the durable executor");
            assertEquals(new ContentBlockRuntime.Health("failing", 0, 0, 1, 0), blocks.blocks.health());
            // Nothing says the journal forgot the pending record: the cell is not vanilla until it does.
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(target)));
            assertTrue(call(new BlockPlaceEvent(target, target.getState(), world.getBlockAt(2, 63, 2), new ItemStack(Material.DIRT),
                player, true, EquipmentSlot.HAND)).isCancelled());

            // Only the failing chunk refuses admission...
            PlayerInteractEvent refused = click(player, solid(5, 63, 5, Material.STONE), BlockFace.UP);
            assertEquals(Event.Result.DENY, refused.useItemInHand());
            assertNotEquals(Event.Result.DENY, refused.useInteractedBlock(), "refused, not reserved");
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(world.getBlockAt(5, 64, 5))));
            // ...every other chunk carries on.
            click(player, solid(20, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            assertEquals(Material.STONE, world.getBlockAt(20, 64, 2).getType());
            assertEquals(4, amount(player));

            // Written again on a timer, never by pausing disk work; each retry waits longer.
            assertEquals(List.of(ContentBlockRuntime.RETRY_TICKS), blocks.main.delays);
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals(List.of(2 * ContentBlockRuntime.RETRY_TICKS), blocks.main.delays);
            broken[0] = false;
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0), blocks.blocks.health());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(target)));
            assertTrue(blocks.main.delays.isEmpty(), "a saved chunk has no retry left");
            click(player, world.getBlockAt(2, 63, 2), BlockFace.UP);
            blocks.settle();
            assertEquals(Material.STONE, target.getType());
            assertEquals(3, amount(player));
        }
    }

    @Test
    void aCommitWriteThatFailsAfterTheWorldChangedKeepsTheRecordUntilItLandsEvenAcrossAnUnload() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            boolean[] broken = {false};
            blocks.journal.beforeWrite(chunk -> { if (broken[0]) throw new IllegalStateException("disk full"); });
            PlayerMock player = player(blocks.stack(5));
            Block target = world.getBlockAt(2, 64, 2);

            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.io.runAll();
            broken[0] = true;
            blocks.settle();
            assertEquals(Material.STONE, target.getType(), "the world changed");
            assertEquals(4, amount(player));
            assertEquals("pending", record(journal(blocks, target), 0).get("status").getAsString(), "disk still says pending");
            assertEquals("failing", blocks.blocks.health().state());

            // The only true record is in memory: an unload keeps it, and writes it again at once.
            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 0)));
            blocks.settle();
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(target)).orElseThrow().status());
            assertTrue(breakBlock(target, player).isCancelled(), "a break its journal could not record is denied");

            broken[0] = false;
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals("committed", record(journal(blocks, target), 0).get("status").getAsString());
            assertEquals("ready", blocks.blocks.health().state());
            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 0)));
            assertTrue(blocks.blocks.at(position(target)).isEmpty(), "saved, it can leave the cache");
        }
    }

    @Test
    void aReleaseWhoseWriteFailsLeavesItsCellGuardedUntilTheJournalForgetsIt() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            boolean[] broken = {false};
            blocks.journal.beforeWrite(chunk -> { if (broken[0]) throw new IllegalStateException("disk full"); });
            PlayerMock player = player(blocks.stack(5));
            Block target = world.getBlockAt(2, 64, 2);
            Listener protection = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void deny(BlockPlaceEvent event) { event.setCancelled(true); }
            };
            server.getPluginManager().registerEvents(protection, plugin);

            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.io.runAll();
            broken[0] = true;
            blocks.settle();
            HandlerList.unregisterAll(protection);
            assertEquals(Material.AIR, target.getType());
            assertEquals(5, amount(player));
            assertEquals(List.of(ContentBlockRuntime.Resolution.DENIED), blocks.resolutions);
            assertEquals("pending", record(journal(blocks, target), 0).get("status").getAsString());
            // Memory never says none while disk holds the record: a vanilla block placed there now would be guarded
            // evidence after a restart.
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(target)));

            broken[0] = false;
            blocks.main.runScheduled();
            blocks.settle();
            assertNull(journal(blocks, target));
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(target)));
            assertEquals(new ContentBlockRuntime.Health("ready", 0, 0, 0, 0), blocks.blocks.health());
        }
    }

    @Test
    void adventureAndSpectatorNeverPlaceAtTheClickOrAtTheCommit() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            Block support = solid(2, 63, 2, Material.STONE);
            for (GameMode mode : List.of(GameMode.ADVENTURE, GameMode.SPECTATOR)) {
                player.setGameMode(mode);
                PlayerInteractEvent refused = click(player, support, BlockFace.UP);
                assertEquals(Event.Result.DENY, refused.useItemInHand(), mode.name());
                assertNotEquals(Event.Result.DENY, refused.useInteractedBlock(), mode.name());
            }
            blocks.settle();
            assertTrue(blocks.resolutions.isEmpty(), "nothing was reserved");

            player.setGameMode(GameMode.SURVIVAL);
            click(player, support, BlockFace.UP);
            blocks.io.runAll();
            player.setGameMode(GameMode.ADVENTURE);
            blocks.settle();
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            assertEquals(5, amount(player));
            assertEquals(List.of(ContentBlockRuntime.Resolution.STALE), blocks.resolutions);
        }
    }

    @Test
    void aPlacementWhoseStackLeftTheSlotDuringItsEventPlacesNothing() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(5));
            Block target = world.getBlockAt(2, 64, 2);
            Listener mover = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void move(BlockPlaceEvent event) {
                    var inventory = event.getPlayer().getInventory();
                    ItemStack held = inventory.getItemInMainHand();
                    inventory.setItemInMainHand(null);
                    inventory.setItem(8, held);
                }
            };
            server.getPluginManager().registerEvents(mover, plugin);
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            HandlerList.unregisterAll(mover);

            assertEquals(Material.AIR, target.getType());
            assertEquals(5, player.getInventory().getItem(8).getAmount(), "nothing was consumed");
            assertEquals(List.of(ContentBlockRuntime.Resolution.DENIED), blocks.resolutions);
            assertTrue(blocks.blocks.at(position(target)).isEmpty());
            assertNull(journal(blocks, target));
        }
    }

    @Test
    void spawnProtectionTheWorldBorderAndEntitiesThatBlockBuildingRefuseAPlacement() throws Exception {
        world.loadChunk(1, 0);
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(64));
            List<Boolean> canBuild = new ArrayList<>();
            server.getPluginManager().registerEvents(new Listener() {
                @EventHandler(priority = EventPriority.LOWEST) public void on(BlockPlaceEvent event) { canBuild.add(event.canBuild()); }
            }, plugin);

            // Spawn protection is the server's own rule, carried by the event as a native placement carries it. On 26.2 it is
            // centred on the server's respawn world (an API 1.21.4 does not have), on 1.21.4 on the first world: here both.
            server.setSpawnRadius(16);
            server.getPlayerList().addOperator(server.addPlayer().getUniqueId());
            try {
                server.getClass().getMethod("setRespawnWorld", org.bukkit.World.class).invoke(server, world);
            } catch (NoSuchMethodException olderTarget) {
                // Paper 1.21.4: spawn protection belongs to the first world, which this test's world is.
            }
            click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            assertEquals(List.of(false), canBuild);
            assertEquals(Material.AIR, world.getBlockAt(2, 64, 2).getType());
            // A protection plugin may still grant it, as with any native placement; an operator builds anyway.
            Listener grant = new Listener() {
                @EventHandler(priority = EventPriority.HIGH) public void allow(BlockPlaceEvent event) { event.setBuild(true); }
            };
            server.getPluginManager().registerEvents(grant, plugin);
            click(player, world.getBlockAt(2, 63, 2), BlockFace.UP);
            blocks.settle();
            HandlerList.unregisterAll(grant);
            assertEquals(Material.STONE, world.getBlockAt(2, 64, 2).getType());
            player.setOp(true);
            click(player, solid(4, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            player.setOp(false);
            assertEquals(Material.STONE, world.getBlockAt(4, 64, 2).getType());
            click(player, solid(20, 63, 2, Material.STONE), BlockFace.UP);
            blocks.settle();
            assertEquals(Material.STONE, world.getBlockAt(20, 64, 2).getType(), "farther than the spawn radius");
            assertEquals(List.of(false, false, true, true), canBuild);
            server.setSpawnRadius(0);

            // Never outside the world border. (Paper's size is the border's width, MockBukkit's its half-width: x 24 is
            // outside a border of size 16 either way.)
            world.getWorldBorder().setCenter(0, 0);
            world.getWorldBorder().setSize(16);
            PlayerInteractEvent outside = click(player, solid(24, 63, 2, Material.STONE), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, outside.useInteractedBlock(), "refused, not reserved");
            world.getWorldBorder().setSize(1_000);

            // Entities that block building occupy the cell; a dropped item does not.
            List<Class<? extends org.bukkit.entity.Entity>> blocking = List.of(org.bukkit.entity.ArmorStand.class,
                org.bukkit.entity.boat.OakBoat.class, org.bukkit.entity.minecart.RideableMinecart.class,
                org.bukkit.entity.EnderCrystal.class);
            int x = 6;
            for (var type : blocking) {
                Location centre = new Location(world, x + .5, 64.2, 6.5);
                org.bukkit.entity.Entity entity = world.spawn(centre, type);
                PlayerInteractEvent buried = click(player, solid(x, 63, 6, Material.STONE), BlockFace.UP);
                assertNotEquals(Event.Result.DENY, buried.useInteractedBlock(), type.getSimpleName());
                entity.remove();
                x += 2;
            }
            world.dropItem(new Location(world, x + .5, 64.2, 6.5), new ItemStack(Material.DIRT));
            click(player, solid(x, 63, 6, Material.STONE), BlockFace.UP);
            blocks.settle();
            assertEquals(Material.STONE, world.getBlockAt(x, 64, 6).getType(), "an item on the ground never blocks a placement");
        }
    }

    @Test
    void admissionIsRefusedWithTheItemKeptOnceTwoHundredFiftySixOperationsArePending() throws Exception {
        world.loadChunk(1, 0);
        try (Harness blocks = new Harness(plan(STONE))) {
            // A stack reserves at most as many cells as it holds items: four full stacks fill the journal's operations.
            List<PlayerMock> players = List.of(player(blocks.stack(64)), player(blocks.stack(64)), player(blocks.stack(64)),
                player(blocks.stack(64)));
            for (int x = 0; x < 16; x++) {
                for (int z = 0; z < 16; z++) {
                    PlayerInteractEvent click = click(players.get(x / 4), solid(x, 63, z, Material.STONE), BlockFace.UP);
                    assertEquals(Event.Result.DENY, click.useInteractedBlock(), x + "," + z);
                }
            }
            assertEquals(ContentBlockRuntime.MAX_PENDING_OPERATIONS, blocks.blocks.health().pending());

            PlayerMock late = player(blocks.stack(1));
            PlayerInteractEvent refused = click(late, solid(16, 63, 0, Material.STONE), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, refused.useInteractedBlock());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(world.getBlockAt(16, 64, 0))));
            assertEquals(1, amount(late));
        }
    }

    @Test
    void aStackReservesAtMostAsManyCellsAsItHoldsItems() throws Exception {
        try (Harness blocks = new Harness(plan(STONE))) {
            PlayerMock player = player(blocks.stack(2));
            List<PlayerInteractEvent> clicks = new ArrayList<>();
            for (int x = 2; x <= 6; x += 2) clicks.add(click(player, solid(x, 63, 2, Material.STONE), BlockFace.UP));

            assertEquals(Event.Result.DENY, clicks.get(0).useInteractedBlock());
            assertEquals(Event.Result.DENY, clicks.get(1).useInteractedBlock());
            assertNotEquals(Event.Result.DENY, clicks.get(2).useInteractedBlock(), "two items never hold three reservations");
            assertEquals(2, blocks.blocks.health().pending());
            blocks.settle();
            // Ticket 14: the second reservation's record joins its chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals(Material.STONE, world.getBlockAt(2, 64, 2).getType());
            assertEquals(Material.STONE, world.getBlockAt(4, 64, 2).getType());
            assertEquals(Material.AIR, world.getBlockAt(6, 64, 2).getType());
            assertEquals(0, amount(player));
        }
    }

    @Test
    void theCacheHoldsAtMostFourThousandNinetySixInstancesAndAChunkThatDoesNotFitStaysGuarded() throws Exception {
        for (int chunkX = 0; chunkX <= 16; chunkX++) {
            // The chunk that cannot fit loads last, on its own.
            if (chunkX < 16) world.loadChunk(chunkX, 4);
            List<JsonObject> records = new ArrayList<>();
            int count = chunkX < 16 ? 256 : 1;
            for (int index = 0; index < count; index++) {
                records.add(record(world.getBlockAt(chunkX * 16 + index % 16, 64, 64 + index / 16), "committed"));
            }
            writeChunk(world, chunkX, 4, records);
        }

        try (Harness blocks = new Harness(plan(STONE))) {
            assertEquals(ContentBlockRuntime.MAX_CACHED_INSTANCES, blocks.blocks.health().cached());
            Block lastChunk = world.getBlockAt(16 * 16, 64, 64);
            world.loadChunk(16, 4);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(16, 4), false));
            blocks.settle();
            assertEquals(ContentBlockRuntime.MAX_CACHED_INSTANCES, blocks.blocks.health().cached());
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(lastChunk)),
                "records that do not fit stay unread, so their cells stay guarded");
            PlayerMock player = player(blocks.stack(5));
            PlayerInteractEvent refused = click(player, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, refused.useInteractedBlock());
            assertEquals(5, amount(player));

            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 4)));
            blocks.settle();
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(lastChunk)));
            assertEquals(ContentBlockRuntime.MAX_CACHED_INSTANCES - 256 + 1, blocks.blocks.health().cached());
        }
    }

    @Test
    void facesSupportNativeUseAndEntitiesDecideWhetherAClickReserves() throws Exception {
        String config = STONE.replace("\"wall\":true,\"ceiling\":true", "\"wall\":false,\"ceiling\":false")
            .replace("\"supportFilters\":[]", "\"supportFilters\":[{\"effect\":\"deny\",\"tag\":\"minecraft:logs\"}]");
        try (Harness blocks = new Harness(plan(config))) {
            PlayerMock player = player(blocks.stack(5));

            PlayerInteractEvent wall = click(player, solid(2, 64, 2, Material.STONE), BlockFace.NORTH);
            PlayerInteractEvent log = click(player, solid(4, 63, 4, Material.OAK_LOG), BlockFace.UP);
            PlayerInteractEvent table = click(player, solid(6, 63, 6, Material.CRAFTING_TABLE), BlockFace.UP);
            PlayerMock standing = server.addPlayer();
            standing.teleport(new Location(world, 8.5, 64, 8.5));
            PlayerInteractEvent buried = click(player, solid(8, 63, 8, Material.STONE), BlockFace.UP);
            for (PlayerInteractEvent refused : List.of(wall, log, buried)) {
                assertEquals(Event.Result.DENY, refused.useItemInHand());
                assertNotEquals(Event.Result.DENY, refused.useInteractedBlock());
            }
            // A crafting table clicked without sneaking opens; the Item neither places nor uses its carrier.
            assertEquals(Event.Result.DENY, table.useItemInHand());
            assertNotEquals(Event.Result.DENY, table.useInteractedBlock());
            blocks.settle();
            assertTrue(blocks.resolutions.isEmpty());

            Listener denial = new Listener() {
                @EventHandler public void deny(PlayerInteractEvent event) { event.setUseItemInHand(Event.Result.DENY); }
            };
            server.getPluginManager().registerEvents(denial, plugin);
            click(player, solid(10, 63, 10, Material.STONE), BlockFace.UP);
            HandlerList.unregisterAll(denial);
            blocks.settle();
            assertTrue(blocks.resolutions.isEmpty(), "denied item use never places");

            player.setSneaking(true);
            click(player, world.getBlockAt(6, 63, 6), BlockFace.UP);
            click(player, solid(12, 63, 12, Material.DIRT), BlockFace.UP);
            blocks.settle();
            // Ticket 14: the second reservation's record joins its chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals(Material.STONE, world.getBlockAt(6, 64, 6).getType());
            assertEquals(Material.STONE, world.getBlockAt(12, 64, 12).getType());
            assertEquals(3, amount(player));
        }
    }

    private record Scene(Harness blocks, PlayerMock player, Block support, Block target) {}

    /** The runtime with its journal on a queue of disk work and a queue of later ticks, both driven by the test. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main;
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final BukkitContentBlockListener listener;
        final List<ContentBlockRuntime.Resolution> resolutions = new ArrayList<>();

        Harness(ContentPlan plan) { this(plan, true); }

        Harness(ContentPlan plan, boolean settle) { this(plan, settle, new QueuedMain()); }

        Harness(ContentPlan plan, boolean settle, QueuedMain main) {
            this.main = main;
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            blocks.budget().useClock(() -> 0L);
            blocks.onResolved((instance, resolution) -> resolutions.add(resolution));
            listener = new BukkitContentBlockListener(blocks);
            server.getPluginManager().registerEvents(listener, plugin);
            blocks.start();
            if (settle) settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        ItemStack stack(int amount) { return items.create(active.snapshot().items().get(KEY), amount); }

        ContentBlockProfile profile() { return active.snapshot().capability(KEY, ContentBlockProfile.class).orElseThrow(); }

        /**
         * Retires the journal and lets it finish what it had queued, as the kernel's durable executor would: the next
         * journal on the same directory starts only after it.
         */
        @Override public void close() {
            HandlerList.unregisterAll(listener);
            journal.retire();
            io.runAll();
        }
    }

    /** Flow's own block-events listener and runtime, so the PLACE counted is the one Extensions would see. */
    private final class FlowObserver implements AutoCloseable {
        final List<BlockEventsExtensionContract.Occurrence> places = new ArrayList<>();
        private final Listener listener;
        private final AutoCloseable runtime;

        FlowObserver() throws Exception {
            Class<?> runtimeType = Class.forName("com.apeyron.theatron.module.flow.BlockEventsExtensionRuntime");
            var constructor = runtimeType.getDeclaredConstructor(java.util.function.BooleanSupplier.class, Logger.class);
            constructor.setAccessible(true);
            Object created = constructor.newInstance((java.util.function.BooleanSupplier) () -> true, LOGGER);
            var listenerConstructor = Class.forName("com.apeyron.theatron.module.flow.BlockEventsExtensionListener")
                .getDeclaredConstructor(runtimeType);
            listenerConstructor.setAccessible(true);
            listener = (Listener) listenerConstructor.newInstance(created);
            runtime = (AutoCloseable) created;
            ((BlockEventsExtensionContract) created).subscribe(BlockEventsExtensionContract.Kind.PLACE, places::add);
            server.getPluginManager().registerEvents(listener, plugin);
        }

        @Override public void close() throws Exception {
            HandlerList.unregisterAll(listener);
            runtime.close();
        }
    }

    /** Disk work waits here until the test runs it; {@code direct}, it runs at once, inside whoever queued it. */
    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        boolean direct;
        @Override public void execute(Runnable task) {
            if (direct) task.run();
            else tasks.add(task);
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /**
     * A later tick: whatever the runtime hands the server thread waits here until the test runs it. Work scheduled
     * {@code later} (a retry timer, a deferred callback) waits apart, until the test lets that time pass.
     */
    private static class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        final List<Runnable> scheduled = new ArrayList<>();
        final List<Long> delays = new ArrayList<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            scheduled.add(task);
            delays.add(delayTicks);
            return () -> {
                int index = scheduled.indexOf(task);
                if (index >= 0) { scheduled.remove(index); delays.remove(index); }
            };
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
        /** Lets the scheduled time pass: everything scheduled so far runs. */
        void runScheduled() {
            List<Runnable> due = List.copyOf(scheduled);
            scheduled.clear();
            delays.clear();
            due.forEach(Runnable::run);
        }
    }

    /** Like Paper's: work handed to it on the server thread runs at once, inside the caller. */
    private static final class InlineMain extends QueuedMain {
        @Override public void execute(Runnable task) {
            if (org.bukkit.Bukkit.isPrimaryThread()) task.run();
            else tasks.add(task);
        }
    }

    private static ContentPlan plan(String config) throws Exception {
        return ContentRuntimeFixture.parse(ContentBlockProfileContractTest.blockItem(config));
    }

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        PlayerInteractEvent event = new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK,
            player.getInventory().getItemInMainHand(), clicked, face, EquipmentSlot.HAND);
        server.getPluginManager().callEvent(event);
        return event;
    }

    private BlockBreakEvent breakBlock(Block block, Player player) {
        BlockBreakEvent event = new BlockBreakEvent(block, player);
        server.getPluginManager().callEvent(event);
        return event;
    }

    private List<BlockPlaceEvent> audit() {
        List<BlockPlaceEvent> placements = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockPlaceEvent event) { if (!event.isCancelled()) placements.add(event); }
        }, plugin);
        return placements;
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private static Map<BlockFace, Material> neighbours(Block block) {
        Map<BlockFace, Material> types = new LinkedHashMap<>();
        for (BlockFace face : List.of(BlockFace.NORTH, BlockFace.SOUTH, BlockFace.EAST, BlockFace.WEST, BlockFace.UP)) {
            types.put(face, block.getRelative(face).getType());
        }
        return types;
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static ContentBlockInstance.Chunk chunk(Block block) { return ContentBlockInstance.Chunk.of(position(block)); }

    private static JsonObject journal(Harness blocks, Block block) throws Exception {
        Path file = blocks.journal.file(chunk(block));
        return Files.exists(file) ? JsonParser.parseString(Files.readString(file)).getAsJsonObject() : null;
    }

    private static JsonObject record(JsonObject journal, int index) {
        return journal.getAsJsonArray("records").get(index).getAsJsonObject();
    }

    private static List<String> statuses(JsonObject journal) {
        List<String> statuses = new ArrayList<>();
        journal.getAsJsonArray("records").forEach(entry -> statuses.add(entry.getAsJsonObject().get("status").getAsString()));
        return statuses;
    }

    private Path file(WorldMock where, int chunkX, int chunkZ) {
        return root.resolve("journal").resolve(where.getUID().toString()).resolve(chunkX + "_" + chunkZ + ".json");
    }

    private JsonObject record(Block block, String status) throws Exception {
        JsonObject record = new JsonObject();
        record.addProperty("instanceId", UUID.randomUUID().toString());
        record.addProperty("x", block.getX());
        record.addProperty("y", block.getY());
        record.addProperty("z", block.getZ());
        JsonObject rootCell = new JsonObject();
        rootCell.addProperty("x", block.getX());
        rootCell.addProperty("y", block.getY());
        rootCell.addProperty("z", block.getZ());
        record.add("root", rootCell);
        record.addProperty("itemKey", KEY);
        record.addProperty("profileRevision", "c".repeat(64));
        record.addProperty("stateRevision", 0);
        record.addProperty("fingerprint", "minecraft:stone");
        record.addProperty("status", status);
        return record;
    }

    private void writeChunk(WorldMock where, int chunkX, int chunkZ, List<JsonObject> records) throws Exception {
        JsonObject file = new JsonObject();
        file.addProperty("schemaVersion", FileContentBlockJournal.LEGACY_SCHEMA_VERSION);
        file.addProperty("worldId", where.getUID().toString());
        file.addProperty("chunkX", chunkX);
        file.addProperty("chunkZ", chunkZ);
        JsonArray entries = new JsonArray();
        records.forEach(entries::add);
        file.add("records", entries);
        Path target = file(where, chunkX, chunkZ);
        Files.createDirectories(target.getParent());
        Files.writeString(target, CanonicalJson.serialize(file));
    }

    /** A real event through the plugin manager, as Paper raises it; every registered listener sees it. */
    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private PlayerInteractEvent use(Player player, ItemStack held, Block clicked) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, held, clicked, BlockFace.UP, EquipmentSlot.HAND));
    }

    private static List<BlockState> states(Block... blocks) {
        List<BlockState> states = new ArrayList<>();
        for (Block block : blocks) states.add(block.getState());
        return states;
    }

    private static List<BlockPosition> positions(List<BlockState> states) {
        return states.stream().map(state -> position(state.getBlock())).toList();
    }
}
