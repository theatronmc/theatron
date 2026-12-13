package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Changed;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Request;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.destroystokyo.paper.event.block.BlockDestroyEvent;
import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.ExplosionResult;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.event.world.ChunkUnloadEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIf;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Sprint 134 Ticket 11 on actual world cells: chunk-load reconciliation of only that chunk's records through the one governing
 * check (multi-cell roots and light cells included) under the shared per-tick budget; conflicted instances (inert, reported,
 * closed by a player's break or placement); interrupted operations quarantined with evidence; and every record/world
 * transition (placement, break, state change, light cell, support loss, forced removal, slab merge) cut by a graceful restart
 * and by a crash, each as its own test. A crash is simulated by copying the journal's directory as it is at that moment (what
 * reached disk) and starting the next journal on the copy while the world stays as it was; nothing of the crashed runtime runs
 * again. Disk and later ticks are queues the test drives, so no future is ever waited on.
 */
@org.junit.jupiter.api.Timeout(300)
final class ContentBlockReconciliationTest {
    private static final Logger LOGGER = Logger.getLogger("content-block-reconciliation-test");
    private static final String STONE_KEY = "theatron:marble";
    private static final String GLOW_KEY = "theatron:glowstone_brick";
    private static final String LANTERN_KEY = "theatron:lantern";
    private static final String STRING_KEY = "theatron:silk_thread";
    private static final String DOOR_KEY = "theatron:oak_gate";
    private static final String SLAB_KEY = "theatron:marble_slab";
    private static final RuntimeResourceReference LANTERN = new RuntimeResourceReference("theatron:item", LANTERN_KEY);
    private static final Vector CENTRE_TOP = new Vector(0.5, 1, 0.5);
    /** A full custom stone dropping one gravel when broken without a rule. */
    private static final String STONE = ContentBlockProfileContractTest.breaking("[]", ContentBlockProfileContractTest.FALLBACK);
    private static final String STONE_DATA = "minecraft:stone";

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int players;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock(new ContentBlockDoorSlabShapesTest.DoorServer());
        plugin = MockBukkit.createMockPlugin("TheatronBlockReconciliation");
        world = new DropWorld();
        world.setName("blocks");
        server.addWorld(world);
        world.loadChunk(0, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    // ---- Reconciliation at chunk load.

    @Test
    void aLoadedChunkReconcilesOnlyItsOwnRecordsAndNoChunkIsEverLoadedForIt() throws Exception {
        Path directory = root.resolve("journal-a");
        Block here = solid(2, 64, 2, Material.STONE);
        Block there = world.getBlockAt(18, 64, 2);
        writeChunk(directory, 0, 0, List.of(record(here, "committed", STONE_KEY, STONE_DATA)));
        writeChunk(directory, 1, 0, List.of(record(there, "committed", STONE_KEY, STONE_DATA)));

        try (Harness blocks = new Harness(plan(), directory, false)) {
            List<ContentBlockInstance.Chunk> reads = new ArrayList<>();
            blocks.journal.beforeRead(reads::add);
            blocks.start();

            assertEquals(List.of(chunk(here)), reads, "only the loaded chunk's records are read");
            assertFalse(world.isChunkLoaded(1, 0), "no chunk is loaded to reconcile it");
            assertTrue(blocks.blocks.events().at(position(here)).isPresent(), "the matching block resumes its identity");
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(here).kind());
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(there)), "not read, never vanilla");
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0, 0), blocks.blocks.health());

            // Its own load reads it, and only then is it compared: nothing is there any more.
            world.loadChunk(1, 0);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(1, 0), false));
            blocks.settle();
            assertEquals(List.of(chunk(here), chunk(there)), reads);
            assertEquals(Material.AIR, there.getType(), "never rebuilt");
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, there).reason());
            assertEquals(new ContentBlockRuntime.Health("ready", 2, 0, 0, 0, 1), blocks.blocks.health());
        }
    }

    @Test
    void missingOrReplacedBlocksAreConflictedInertAndReportedAndOnlyABreakOrAPlacementClosesThem() throws Exception {
        Path directory = root.resolve("journal-b");
        Block missing;
        Block replaced;
        Block matching;
        try (Harness first = new Harness(plan(), directory)) {
            missing = place(first, STONE_KEY, 2, 2);
            replaced = place(first, STONE_KEY, 6, 6);
            matching = place(first, STONE_KEY, 10, 10);
            first.stop();
        }
        // Changes no event reported (a command, a plugin's own setType) while the server was down.
        missing.setType(Material.AIR);
        replaced.setType(Material.DIRT);

        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, missing).reason());
            assertEquals(ContentBlockReconciliation.Reason.REPLACED, conflict(blocks, replaced).reason());
            assertEquals(Map.of(position(replaced), "minecraft:dirt"), conflict(blocks, replaced).observed());
            assertTrue(blocks.blocks.events().at(position(matching)).isPresent());
            assertEquals(new ContentBlockRuntime.Health("ready", 3, 0, 0, 0, 2), blocks.blocks.health());

            // Inert: not read, never rebuilt, nothing dropped, and every force but the two closing actions stays refused.
            assertTrue(blocks.blocks.events().at(position(replaced)).isEmpty());
            assertEquals(Material.AIR, missing.getType());
            assertEquals(Material.DIRT, replaced.getType());
            assertTrue(call(new BlockFadeEvent(replaced, replaced.getState())).isCancelled());
            assertTrue(call(new EntityChangeBlockEvent(player(null), replaced, Material.GRASS_BLOCK.createBlockData())).isCancelled());
            assertTrue(call(new BlockFromToEvent(missing.getRelative(BlockFace.UP), missing)).isCancelled(), "no fluid fills a missing cell");
            assertTrue(call(new BlockDestroyEvent(replaced, Material.AIR.createBlockData(), replaced.getBlockData(), 0, true)).isCancelled());
            PlayerInteractEvent custom = click(player(blocks.stack(STONE_KEY, 3)), world.getBlockAt(2, 63, 2), BlockFace.UP);
            assertNotEquals(Event.Result.DENY, custom.useInteractedBlock(), "a custom placement never takes a conflicted cell");
            blocks.settle();
            assertTrue(newDrops(blocks).isEmpty());

            var report = blocks.blocks.report();
            assertEquals(2, report.conflicted().size());
            assertTrue(report.conflicted().get("blocks 2 64 2").startsWith("missing (" + STONE_KEY + "), found minecraft:air"),
                report.conflicted().toString());
            assertTrue(report.conflicted().get("blocks 6 64 6").startsWith("replaced"), report.conflicted().toString());

            // A player's break of the replaced cell is Paper's native break: its own drops stay on, Content samples nothing, and
            // once the cell changed the record closes.
            List<Boolean> dropsOn = monitorBreaks();
            assertTrue(breaker().breakBlock(replaced), "a conflicted cell breaks as its native block");
            assertEquals(List.of(true), dropsOn, "the native block's own drops are not Content's to turn off");
            assertTrue(blocks.blocks.at(position(replaced)).isPresent(), "closed on the next tick, once the cell changed");
            blocks.tick();
            assertTrue(blocks.blocks.at(position(replaced)).isEmpty());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(replaced)));
            assertTrue(newDrops(blocks).isEmpty(), "no custom drops, ever");

            // A placement into the missing cell stands and closes it.
            BlockPlaceEvent placed = call(new BlockPlaceEvent(missing, missing.getState(), world.getBlockAt(2, 63, 2),
                new ItemStack(Material.COBBLESTONE), player(null), true, EquipmentSlot.HAND));
            assertFalse(placed.isCancelled());
            missing.setType(Material.COBBLESTONE);
            blocks.tick();
            assertTrue(blocks.blocks.at(position(missing)).isEmpty());
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(missing)));
            assertTrue(breaker().breakBlock(missing), "vanilla from now on");

            // The journal forgot both; the matching instance still breaks by its profile, once.
            assertEquals(List.of(position(matching)), journalPositions(directory, matching));
            assertEquals(new ContentBlockRuntime.Health("ready", 1, 0, 0, 0, 0), blocks.blocks.health());
            assertTrue(breaker().breakBlock(matching));
            blocks.tick();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(blocks));
        }
    }

    @Test
    void aChangeNoEventReportedIsAConflictNeverDropsOrRecreation() throws Exception {
        world.loadChunk(1, 0);
        Path directory = root.resolve("journal-c");
        try (Harness blocks = new Harness(plan(), directory)) {
            Block glass = place(blocks, STONE_KEY, 2, 2);
            Block emptied = place(blocks, STONE_KEY, 6, 6);
            Block elsewhere = place(blocks, STONE_KEY, 20, 2);
            glass.setType(Material.GLASS);
            emptied.setType(Material.AIR);
            elsewhere.setType(Material.DIRT);

            // Read live, as a reconciliation would find it: conflicted while it lasts, recorded only once a player's action ends it.
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(glass).kind());
            assertTrue(blocks.blocks.events().at(position(glass)).isEmpty());
            assertEquals(0, blocks.blocks.health().conflicted());
            assertEquals(Material.GLASS, glass.getType(), "never recreated");
            assertTrue(breaker().breakBlock(glass));
            assertEquals(ContentBlockReconciliation.Reason.UNREPORTED, conflict(blocks, glass).reason());
            assertEquals(Map.of(position(glass), "minecraft:glass"), conflict(blocks, glass).observed());
            blocks.tick();
            assertTrue(blocks.blocks.at(position(glass)).isEmpty());
            // One that comes back by itself is its instance again.
            Block restored = place(blocks, STONE_KEY, 10, 10);
            restored.setType(Material.GLASS);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(restored).kind());
            restored.setType(Material.STONE);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(restored).kind());

            BlockPlaceEvent placed = call(new BlockPlaceEvent(emptied, emptied.getState(), world.getBlockAt(6, 63, 6),
                new ItemStack(Material.OAK_PLANKS), player(null), true, EquipmentSlot.HAND));
            assertFalse(placed.isCancelled(), "a placement into it closes it");
            emptied.setType(Material.OAK_PLANKS);
            blocks.tick();
            assertTrue(blocks.blocks.at(position(emptied)).isEmpty());

            // Its chunk's next load finds it the same way.
            unload(1, 0);
            world.loadChunk(1, 0);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(1, 0), false));
            blocks.settle();
            assertEquals(ContentBlockReconciliation.Reason.REPLACED, conflict(blocks, elsewhere).reason());
            assertEquals(Material.DIRT, elsewhere.getType());
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#doorHalfNames")
    void aSupportDependentInstanceWhoseSupportVanishedUnreportedIsConflictedNotRemovedWithDrops() throws Exception {
        Path directory = root.resolve("journal-d");
        Block string;
        Block door;
        try (Harness first = new Harness(plan(), directory)) {
            string = place(first, STRING_KEY, 2, 2);
            door = place(first, DOOR_KEY, 6, 6);
            first.stop();
        }
        world.getBlockAt(2, 63, 2).setType(Material.AIR);
        world.getBlockAt(6, 63, 6).setType(Material.AIR);

        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(ContentBlockReconciliation.Reason.SUPPORT_MISSING, conflict(blocks, string).reason());
            assertEquals(ContentBlockReconciliation.Reason.SUPPORT_MISSING, conflict(blocks, door).reason());
            assertEquals("minecraft:air", conflict(blocks, string).observed().get(position(world.getBlockAt(2, 63, 2))));
            // Vanilla's own survival check (a chorus plant's, a door half's) is still refused and removes nothing.
            assertTrue(call(new BlockDestroyEvent(string, Material.AIR.createBlockData(), string.getBlockData(), 0, true)).isCancelled());
            blocks.tick();
            blocks.tick();
            assertEquals(Material.TRIPWIRE, string.getType());
            assertEquals(Material.OAK_DOOR, door.getType());
            assertEquals(Material.OAK_DOOR, door.getRelative(BlockFace.UP).getType());
            assertTrue(newDrops(blocks).isEmpty(), "not removed with drops");

            assertTrue(breaker().breakBlock(string));
            assertTrue(breaker().breakBlock(door));
            blocks.tick();
            assertTrue(blocks.blocks.at(position(string)).isEmpty());
            assertTrue(blocks.blocks.at(position(door)).isEmpty());
            assertTrue(blocks.blocks.at(position(door.getRelative(BlockFace.UP))).isEmpty(), "a door's two records close together");
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    @DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#doorHalfNames")
    void aDoorIsReconciledAsOneInstanceAndRecordsThatDisagreeAreAConflict() throws Exception {
        Path directory = root.resolve("journal-e");
        Block lower;
        try (Harness first = new Harness(plan(), directory)) {
            lower = place(first, DOOR_KEY, 2, 2);
            first.stop();
        }
        Block upper = lower.getRelative(BlockFace.UP);
        try (Harness blocks = new Harness(plan(), directory)) {
            assertTrue(blocks.blocks.events().at(position(lower)).isPresent(), "resumed, read from either half");
            assertTrue(blocks.blocks.events().at(position(upper)).isPresent());
            blocks.stop();
        }
        upper.setType(Material.AIR);
        try (Harness blocks = new Harness(plan(), directory)) {
            var conflict = conflict(blocks, lower);
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict.reason());
            assertEquals(List.of(position(lower), position(upper)), conflict.cells());
            assertEquals(conflict, conflict(blocks, upper), "one instance, one conflict");
            assertEquals(1, blocks.blocks.health().conflicted());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(upper).kind());
            assertTrue(breaker().breakBlock(lower));
            blocks.tick();
            assertTrue(blocks.blocks.at(position(lower)).isEmpty());
            assertTrue(blocks.blocks.at(position(upper)).isEmpty());
            assertTrue(newDrops(blocks).isEmpty());
            blocks.stop();
        }

        // A door's lower record without its upper one: its records disagree.
        Path orphan = root.resolve("journal-e2");
        Block half = world.getBlockAt(6, 64, 6);
        writeChunk(orphan, 0, 0, List.of(record(half, "committed", DOOR_KEY, "minecraft:oak_door[facing=north,half=lower,hinge=left]")));
        try (Harness blocks = new Harness(plan(), orphan)) {
            assertEquals(ContentBlockReconciliation.Reason.RECORDS_DISAGREE, conflict(blocks, half).reason());
            assertEquals(List.of(position(half), position(half.getRelative(BlockFace.UP))), conflict(blocks, half).cells());
        }
    }

    @Test
    void listedLightCellsNoLongerHoldingLightAreReleasedAndNeverRecreated() throws Exception {
        Path directory = root.resolve("journal-f");
        Block lit;
        Block gone;
        List<BlockPosition> litCells;
        List<BlockPosition> goneCells;
        try (Harness first = new Harness(plan(), directory)) {
            lit = place(first, GLOW_KEY, 2, 2);
            gone = place(first, GLOW_KEY, 8, 8);
            litCells = first.blocks.at(position(lit)).orElseThrow().light().cells();
            goneCells = first.blocks.at(position(gone)).orElseThrow().light().cells();
            assertEquals(5, litCells.size());
            first.stop();
        }
        Block filled = block(litCells.get(0));
        Block darkened = block(litCells.get(1));
        filled.setType(Material.STONE);
        darkened.setType(Material.AIR);
        gone.setType(Material.AIR);
        block(goneCells.get(0)).setType(Material.AIR);

        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(litCells.subList(2, 5), blocks.blocks.at(position(lit)).orElseThrow().light().cells());
            assertEquals(Material.STONE, filled.getType(), "never overwritten");
            assertEquals(Material.AIR, darkened.getType(), "never lit again");
            assertEquals(litCells.subList(2, 5), lightCells(journalRecord(directory, lit)), "the release is written");
            // A conflicted instance releases what went dark too, and keeps what is lit: no block writes for it.
            assertEquals(goneCells.subList(1, 5), blocks.blocks.at(position(gone)).orElseThrow().light().cells());
            for (BlockPosition cell : goneCells.subList(1, 5)) assertEquals(Material.LIGHT, block(cell).getType());
            // Its closing takes Content's own light with it.
            call(new BlockPlaceEvent(gone, gone.getState(), world.getBlockAt(8, 63, 8), new ItemStack(Material.DIRT), player(null), true,
                EquipmentSlot.HAND));
            gone.setType(Material.DIRT);
            blocks.tick();
            for (BlockPosition cell : goneCells.subList(1, 5)) assertEquals(Material.AIR, block(cell).getType());
            assertTrue(blocks.blocks.at(position(gone)).isEmpty());
        }
    }

    @Test
    void pendingRemovingAndChangingRecordsFoundAtStartAreQuarantinedWithTheirEvidenceAndNeverReplayed() throws Exception {
        Path directory = root.resolve("journal-g");
        Block pending = world.getBlockAt(2, 64, 2);
        Block removing = solid(6, 64, 6, Material.STONE);
        Block changing = solid(10, 64, 10, Material.STONE);
        Block lit = solid(10, 65, 10, Material.LIGHT);
        JsonObject change = record(changing, "changing", LANTERN_KEY, STONE_DATA);
        change.addProperty("state", "off");
        change.add("light", light(12, lit));
        writeChunk(directory, 0, 0, List.of(record(pending, "pending", STONE_KEY, STONE_DATA),
            record(removing, "removing", STONE_KEY, STONE_DATA), change));

        for (int start = 0; start < 2; start++) {
            try (Harness blocks = new Harness(plan(), directory)) {
                assertEquals(new ContentBlockRuntime.Health("ready", 3, 0, 0, 3, 0), blocks.blocks.health());
                for (Block cell : List.of(pending, removing, changing)) {
                    assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(cell).kind());
                    assertTrue(blocks.blocks.events().at(position(cell)).isEmpty());
                }
                assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, blocks.blocks.states().change(Request.set(player(null).getUniqueId(),
                    position(changing), LANTERN, 0, "on")));
                assertEquals(Material.AIR, pending.getType(), "no block is rebuilt from a journal entry");
                assertEquals(Material.STONE, removing.getType(), "no block is removed and nothing drops for it");
                assertEquals(Material.LIGHT, lit.getType(), "no light is replayed or cleaned");
                assertTrue(newDrops(blocks).isEmpty());
                var interrupted = blocks.blocks.report().interrupted();
                assertEquals("pending, found minecraft:air", interrupted.get("blocks 2 64 2"));
                assertEquals("removing, found minecraft:stone", interrupted.get("blocks 6 64 6"));
                assertEquals("changing, found minecraft:stone", interrupted.get("blocks 10 64 10"));
                blocks.stop();
            }
        }
        // One evidence file per interrupted instance, written at the first start and kept as it was.
        assertEquals(1, evidence(directory, "pending").size());
        assertEquals(1, evidence(directory, "removing").size());
        JsonObject changed = evidence(directory, "changing").get(0);
        assertEquals("changing", changed.get("interrupted").getAsString());
        assertEquals("changing", changed.getAsJsonArray("records").get(0).getAsJsonObject().get("status").getAsString());
        assertEquals(Map.of("10,64,10", STONE_DATA, "10,65,10", lit.getBlockData().getAsString()), observed(changed));
        assertEquals(3, Files.list(directory.resolve("quarantine")).count());
        assertEquals(3, journalRecords(directory, 0, 0).size(), "the records stay in the journal");
    }

    // ---- The budget.

    @Test
    void reconciliationSpreadsOverTicksUnderTheSharedBudgetAndMeasuresEachTick() throws Exception {
        Path directory = root.resolve("journal-h");
        List<JsonObject> records = new ArrayList<>();
        List<Block> cells = new ArrayList<>();
        for (int index = 0; index < 100; index++) {
            Block cell = solid(index % 16, 70, index / 16, Material.STONE);
            cells.add(cell);
            records.add(record(cell, "committed", STONE_KEY, STONE_DATA));
        }
        writeChunk(directory, 0, 0, records);

        try (Harness blocks = new Harness(plan(), directory, false)) {
            // This test measures real reconciliation cost, not the ceiling's determinism, so it opts back into the real clock.
            blocks.blocks.budget().useClock(System::nanoTime);
            blocks.start();
            ContentBlockReconciliation reconciliation = blocks.blocks.reconciliation();
            assertEquals(68, reconciliation.reconciling(), "32 in the loading tick, the rest after");
            Block last = cells.get(99);
            // Not reached yet: owned, guarded and inert, never vanilla.
            assertEquals(ContentBlockRuntime.Ownership.OWNED, blocks.blocks.ownership(position(last)));
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(last).kind());
            assertTrue(blocks.blocks.events().at(position(last)).isEmpty());
            assertTrue(call(new BlockFadeEvent(last, last.getState())).isCancelled());
            for (int tick = 0; tick < 10 && reconciliation.reconciling() > 0; tick++) blocks.tick();

            var ticks = reconciliation.reports();
            assertEquals(List.of(32, 32, 32, 4), ticks.stream().map(ContentBlockReconciliation.TickReport::instances).toList());
            for (var tick : ticks) {
                assertTrue(tick.instances() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK);
                assertTrue(tick.elapsedNanos() > 0, "measured");
            }
            System.out.println("Ticket 11 reconciliation of 100 instances, per tick (instances, µs): " + ticks.stream()
                .map(tick -> tick.instances() + "/" + tick.elapsedNanos() / 1_000).toList());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(last).kind());
            assertEquals(0, blocks.blocks.health().conflicted());
        }

        // Two chunks loading in one tick share it.
        Path shared = root.resolve("journal-h2");
        for (int chunkX = 1; chunkX <= 2; chunkX++) {
            List<JsonObject> twenty = new ArrayList<>();
            for (int index = 0; index < 20; index++) {
                twenty.add(record(solid(chunkX * 16 + index % 16, 70, index / 16, Material.STONE), "committed", STONE_KEY, STONE_DATA));
            }
            writeChunk(shared, chunkX, 0, twenty);
        }
        try (Harness blocks = new Harness(plan(), shared)) {
            for (int chunkX = 1; chunkX <= 2; chunkX++) {
                world.loadChunk(chunkX, 0);
                server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(chunkX, 0), false));
            }
            blocks.settle();
            blocks.tick();
            assertEquals(List.of(32, 8), blocks.blocks.reconciliation().reports().stream()
                .map(ContentBlockReconciliation.TickReport::instances).toList());
        }
    }

    @Test
    void theTimeTargetEndsATickEarlyButItsFirstVisitAlwaysRuns() throws Exception {
        Path directory = root.resolve("journal-i");
        List<JsonObject> records = new ArrayList<>();
        for (int index = 0; index < 10; index++) records.add(record(solid(index, 70, 0, Material.STONE), "committed", STONE_KEY, STONE_DATA));
        writeChunk(directory, 0, 0, records);
        for (long step : List.of(1_000_000L, 5_000_000L)) {
            try (Harness blocks = new Harness(plan(), directory, false)) {
                AtomicLong clock = new AtomicLong();
                blocks.blocks.budget().useClock(() -> clock.addAndGet(step));
                blocks.start();
                for (int tick = 0; tick < 20 && blocks.blocks.reconciliation().reconciling() > 0; tick++) blocks.tick();
                List<Integer> perTick = blocks.blocks.reconciliation().reports().stream()
                    .map(ContentBlockReconciliation.TickReport::instances).toList();
                // 1 ms a visit: a second visit starts under the 2 ms target, a third would start at it. 5 ms: only the first.
                assertEquals(step == 1_000_000L ? List.of(2, 2, 2, 2, 2) : Collections.nCopies(10, 1), perTick, "step " + step);
                blocks.stop();
            }
        }
    }

    @Test
    void aPublicationReconcilesWhatContentsEmptyStartPlanCouldNot() throws Exception {
        Path directory = root.resolve("journal-j");
        Block matching = solid(2, 64, 2, Material.STONE);
        Block missing = world.getBlockAt(4, 64, 4);
        writeChunk(directory, 0, 0, List.of(record(matching, "committed", STONE_KEY, STONE_DATA),
            record(missing, "committed", STONE_KEY, STONE_DATA)));
        try (Harness blocks = new Harness(ContentPlan.empty(ContentRuntimeFixture.PRESENTATION_HASH), directory)) {
            assertEquals(2, blocks.blocks.reconciliation().waiting(), "no profile to compare with yet");
            assertEquals(0, blocks.blocks.health().conflicted(), "not guessed");
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(matching).kind());
            assertTrue(call(new BlockFadeEvent(matching, matching.getState())).isCancelled(), "guarded meanwhile");

            blocks.active.activate(plan());
            blocks.blocks.afterPublication();
            blocks.settle();
            assertEquals(0, blocks.blocks.reconciliation().waiting());
            assertTrue(blocks.blocks.events().at(position(matching)).isPresent());
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, missing).reason());
        }
    }

    // ---- Crash windows: placement.

    @Test
    void placementGracefulRestartForgetsAReservationThatNeverReachedTheWorldAndResumesACommittedOne() throws Exception {
        Path directory = root.resolve("journal-k");
        Block reserved = world.getBlockAt(2, 64, 2);
        Block committed = world.getBlockAt(8, 64, 8);
        PlayerMock first = player(null);
        PlayerMock second = player(null);
        try (Harness blocks = new Harness(plan(), directory)) {
            first.getInventory().setItemInMainHand(blocks.stack(GLOW_KEY, 5));
            second.getInventory().setItemInMainHand(blocks.stack(GLOW_KEY, 5));
            click(first, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(second, solid(8, 63, 8, Material.STONE), BlockFace.UP);
            // Ticket 14: two reservations of one chunk in one tick: the second joins the chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.io.runAll();
            // The first stops between its durable reservation and its commit; the second commits and stops before that lands.
            blocks.main.tasks.removeLast().run();
            assertEquals(Material.AIR, reserved.getType());
            assertEquals(Material.STONE, committed.getType());
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(reserved)), "released, then forgotten");
            assertEquals(5, amount(first), "nothing consumed");
            ContentBlockInstance instance = blocks.blocks.at(position(committed)).orElseThrow();
            assertEquals(ContentBlockInstance.Status.COMMITTED, instance.status());
            assertEquals(5, instance.light().cells().size());
            assertTrue(blocks.blocks.events().at(position(committed)).isPresent());
            assertEquals(4, amount(second), "consumed once");
        }
    }

    @Test
    void placementInterruptedBeforeOrAfterTheWorldChangedIsQuarantinedAndNeverReplayed() throws Exception {
        Path directory = root.resolve("journal-l");
        Block before = world.getBlockAt(2, 64, 2);
        Block after = world.getBlockAt(8, 64, 8);
        PlayerMock first = player(null);
        PlayerMock second = player(null);
        Path crashed;
        List<BlockPosition> lit;
        try (Harness blocks = new Harness(plan(), directory)) {
            first.getInventory().setItemInMainHand(blocks.stack(GLOW_KEY, 5));
            second.getInventory().setItemInMainHand(blocks.stack(GLOW_KEY, 5));
            click(first, solid(2, 63, 2, Material.STONE), BlockFace.UP);
            click(second, solid(8, 63, 8, Material.STONE), BlockFace.UP);
            // Ticket 14: two reservations of one chunk in one tick: the second joins the chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.io.runAll();
            // The second commits (block, light, one item); its commit never reaches disk. The first never commits.
            blocks.main.tasks.removeLast().run();
            lit = blocks.blocks.at(position(after)).orElseThrow().light().cells();
            crashed = blocks.crash();
        }
        try (Harness blocks = new Harness(plan(), crashed)) {
            assertEquals(ContentBlockInstance.Status.PENDING, blocks.blocks.at(position(before)).orElseThrow().status());
            assertEquals(ContentBlockInstance.Status.PENDING, blocks.blocks.at(position(after)).orElseThrow().status());
            assertEquals(Material.AIR, before.getType(), "never placed from the journal");
            assertEquals(5, amount(first), "never consumed");
            assertEquals(Material.STONE, after.getType(), "never removed");
            for (BlockPosition cell : lit) assertEquals(Material.LIGHT, block(cell).getType(), "its light neither cleared nor recreated");
            assertEquals(4, amount(second), "consumed once, never refunded");
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(after).kind());
            assertTrue(call(new BlockPlaceEvent(before, before.getState(), world.getBlockAt(2, 63, 2), new ItemStack(Material.DIRT),
                player(null), true, EquipmentSlot.HAND)).isCancelled(), "quarantined cells stay guarded");
            assertEquals(2, blocks.blocks.health().quarantined());
            List<Map<String, String>> seen = evidence(crashed, "pending").stream().map(this::observed).toList();
            assertTrue(seen.stream().anyMatch(cells -> cells.size() == 6 && "minecraft:air".equals(cells.get("2,64,2"))
                && cells.values().stream().allMatch("minecraft:air"::equals)), "its cell and its light's cells, never lit: " + seen);
            assertTrue(seen.stream().anyMatch(cells -> STONE_DATA.equals(cells.get("8,64,8")) && cells.size() == 6), seen.toString());
        }
    }

    // ---- Crash windows: break.

    @Test
    void breakGracefulRestartCompletesTheBreakOnceWhetherOrNotItsPendingRemovalLanded() throws Exception {
        Path directory = root.resolve("journal-m");
        Block queued;
        Block landed;
        try (Harness blocks = new Harness(plan(), directory)) {
            queued = place(blocks, STONE_KEY, 2, 2);
            landed = place(blocks, STONE_KEY, 8, 8);
            assertTrue(breaker().breakBlock(queued));
            assertTrue(breaker().breakBlock(landed));
            blocks.io.runAll();
            blocks.stop();
            assertEquals(List.of("minecraft:gravel x1", "minecraft:gravel x1"), newDrops(blocks), "each break drops once, at close");
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(queued)));
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(landed)));
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    void breakInterruptedIsConflictedOrQuarantinedAndNeverDropsAgain() throws Exception {
        Path directory = root.resolve("journal-n");
        Block unrecorded;
        Block recorded;
        Block reverted;
        Path crashed;
        try (Harness blocks = new Harness(plan(), directory)) {
            world.loadChunk(1, 0);
            unrecorded = place(blocks, STONE_KEY, 2, 2);
            recorded = place(blocks, STONE_KEY, 8, 8);
            // Ticket 14: in another chunk, so its pending removal is its own chunk's first snapshot of the tick.
            reverted = place(blocks, STONE_KEY, 28, 12);
            assertTrue(breaker().breakBlock(recorded));
            assertTrue(breaker().breakBlock(reverted));
            blocks.io.runAll();
            // The pending removal of these two is durable. This one's chunk was already written this tick: its pending removal
            // waits for the chunk's one snapshot of the next tick when the process dies (before Ticket 14 it was queued and not yet
            // durable); either way the journal still holds its record committed.
            assertTrue(breaker().breakBlock(unrecorded));
            crashed = blocks.crash();
        }
        // The chunk save that held one break was lost: the world has the block back.
        reverted.setType(Material.STONE);
        try (Harness blocks = new Harness(plan(), crashed)) {
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, unrecorded).reason(), "committed on disk, gone in the world");
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(recorded)).orElseThrow().status());
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(reverted)).orElseThrow().status());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(reverted).kind());
            assertEquals(Material.STONE, reverted.getType());
            assertEquals(Material.AIR, recorded.getType());
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "no break is ever replayed into drops");
            assertEquals("removing, found minecraft:air", blocks.blocks.report().interrupted().get("blocks 8 64 8"));
            assertEquals("removing, found minecraft:stone", blocks.blocks.report().interrupted().get("blocks 28 64 12"));
        }
    }

    // ---- Crash windows: state change.

    @Test
    void stateChangeGracefulRestartRestoresAnUncommittedChangeAndKeepsACommittedOne() throws Exception {
        Path directory = root.resolve("journal-o");
        Block restored;
        Block changed;
        try (Harness blocks = new Harness(plan(), directory)) {
            restored = place(blocks, LANTERN_KEY, 2, 2);
            changed = place(blocks, LANTERN_KEY, 8, 8);
            use(player(null), restored);
            use(player(null), changed);
            // Ticket 14: two changes of one chunk in one tick: the second joins the chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.io.runAll();
            // The second commits (native state and light); the first is still to commit when the server stops.
            blocks.main.tasks.removeLast().run();
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            ContentBlockInstance off = blocks.blocks.at(position(restored)).orElseThrow();
            assertEquals(Optional.of("off"), off.state());
            assertEquals(0, off.stateRevision());
            assertTrue(off.light().isEmpty());
            assertEquals(Material.AIR, restored.getRelative(BlockFace.UP).getType());
            ContentBlockInstance on = blocks.blocks.at(position(changed)).orElseThrow();
            assertEquals(Optional.of("on"), on.state());
            assertEquals(1, on.stateRevision());
            assertEquals(5, on.light().cells().size());
            assertTrue(blocks.blocks.events().at(position(restored)).isPresent());
            assertTrue(blocks.blocks.events().at(position(changed)).isPresent());
        }
    }

    @Test
    void stateChangeInterruptedIsQuarantinedWithItsLightAsFoundAndNothingReplayed() throws Exception {
        Path directory = root.resolve("journal-p");
        Block unchanged;
        Block changed;
        Path crashed;
        List<BlockPosition> lit;
        try (Harness blocks = new Harness(plan(), directory)) {
            unchanged = place(blocks, LANTERN_KEY, 2, 2);
            changed = place(blocks, LANTERN_KEY, 8, 8);
            use(player(null), unchanged);
            use(player(null), changed);
            // Ticket 14: two changes of one chunk in one tick: the second joins the chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.io.runAll();
            blocks.main.tasks.removeLast().run();
            lit = blocks.blocks.at(position(changed)).orElseThrow().light().cells();
            assertEquals(5, lit.size());
            crashed = blocks.crash();
        }
        try (Harness blocks = new Harness(plan(), crashed)) {
            for (Block cell : List.of(unchanged, changed)) {
                assertEquals(ContentBlockInstance.Status.CHANGING, blocks.blocks.at(position(cell)).orElseThrow().status());
                assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(cell).kind());
            }
            assertEquals(Material.AIR, unchanged.getRelative(BlockFace.UP).getType(), "no light is placed from the journal");
            for (BlockPosition cell : lit) assertEquals(Material.LIGHT, block(cell).getType(), "no light is cleared either");
            blocks.tick();
            for (BlockPosition cell : lit) assertEquals(Material.LIGHT, block(cell).getType());
            List<Map<String, String>> seen = evidence(crashed, "changing").stream().map(this::observed).toList();
            assertTrue(seen.stream().anyMatch(cells -> cells.size() == 6 && "minecraft:light".equals(key(cells.get("8,65,8")))), seen.toString());
            assertTrue(seen.stream().anyMatch(cells -> cells.equals(Map.of("2,64,2", STONE_DATA)) || cells.size() == 6 && cells.containsKey("2,64,2")),
                seen.toString());
        }
    }

    // ---- Crash windows: light cells.

    @Test
    void aLightCellReleaseSurvivesAGracefulRestart() throws Exception {
        Path directory = root.resolve("journal-q");
        Block glow;
        Block filled;
        try (Harness blocks = new Harness(plan(), directory)) {
            glow = place(blocks, GLOW_KEY, 2, 2);
            filled = fillLightCell(blocks, glow);
            blocks.tick();
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            List<BlockPosition> cells = blocks.blocks.at(position(glow)).orElseThrow().light().cells();
            assertEquals(4, cells.size());
            assertFalse(cells.contains(position(filled)));
            assertEquals(Material.COBBLESTONE, filled.getType());
        }
    }

    @Test
    void aLightCellReleaseLostToACrashIsReleasedAgainAtLoadAndNeverRecreated() throws Exception {
        Path directory = root.resolve("journal-r");
        Block glow;
        Block filled;
        Path crashed;
        try (Harness blocks = new Harness(plan(), directory)) {
            glow = place(blocks, GLOW_KEY, 2, 2);
            filled = fillLightCell(blocks, glow);
            blocks.main.runScheduled();
            blocks.main.runAll();
            // The release is queued, not written.
            assertEquals(5, lightCells(journalRecord(directory, glow)).size());
            crashed = blocks.crash();
        }
        try (Harness blocks = new Harness(plan(), crashed)) {
            List<BlockPosition> cells = blocks.blocks.at(position(glow)).orElseThrow().light().cells();
            assertEquals(4, cells.size());
            assertFalse(cells.contains(position(filled)));
            assertEquals(cells, lightCells(journalRecord(crashed, glow)));
            assertEquals(Material.COBBLESTONE, filled.getType(), "released, never overwritten or relit");
            assertTrue(blocks.blocks.events().at(position(glow)).isPresent());
        }
    }

    // ---- Crash windows: support loss.

    @Test
    void supportLossGracefulRestartKeepsItsOneRemovalAndDrops() throws Exception {
        Path directory = root.resolve("journal-s");
        Block string;
        try (Harness blocks = new Harness(plan(), directory)) {
            string = place(blocks, STRING_KEY, 2, 2);
            assertTrue(breaker().breakBlock(world.getBlockAt(2, 63, 2)));
            blocks.tick();
            assertEquals(List.of("minecraft:feather x2"), newDrops(blocks));
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(string)));
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    void supportLossInterruptedIsConflictedOrQuarantinedAndNeverDropsAgain() throws Exception {
        Path directory = root.resolve("journal-t");
        Block unrecorded;
        Block recorded;
        Path beforeAnyWrite;
        Path afterTheFirst;
        try (Harness blocks = new Harness(plan(), directory)) {
            unrecorded = place(blocks, STRING_KEY, 2, 2);
            recorded = place(blocks, STRING_KEY, 8, 8);
            // The first loses its support: removed, dropped, and its write has not landed.
            assertTrue(breaker().breakBlock(world.getBlockAt(2, 63, 2)));
            // The next tick's support check runs on the server thread; its one write (Ticket 14: the removal and its commit are
            // one snapshot of the chunk) waits on disk work that has not run yet.
            blocks.main.runScheduled();
            blocks.main.runAll();
            assertEquals(List.of("minecraft:feather x2"), newDrops(blocks));
            assertEquals(Material.AIR, unrecorded.getType());
            beforeAnyWrite = blocks.copy();
            blocks.settle();
            // The second's support loss is written at once, and the process dies just before that write lands.
            blocks.io.direct = true;
            int[] writes = {0};
            Path[] crash = {null};
            blocks.journal.beforeWrite(chunk -> { if (++writes[0] == 1) crash[0] = blocks.copy(); });
            assertTrue(breaker().breakBlock(world.getBlockAt(8, 63, 8)));
            blocks.tick();
            assertEquals(List.of("minecraft:feather x2"), newDrops(blocks));
            assertEquals(1, writes[0], "Ticket 14: a support loss's pending removal and its commit are one snapshot");
            afterTheFirst = crash[0];
            assertNotNull(afterTheFirst);
            blocks.crash();
        }
        try (Harness blocks = new Harness(plan(), beforeAnyWrite)) {
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, unrecorded).reason());
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), afterTheFirst)) {
            // Before Ticket 14 the pending removal could land alone (removing and air: quarantined). Now nothing of the removal
            // reached disk: committed and air, conflicted. Nothing drops either way.
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, recorded).reason());
            assertEquals(0, blocks.blocks.health().quarantined());
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            assertEquals(Material.AIR, recorded.getType());
        }
    }

    // ---- Crash windows: forced physics removal.

    @Test
    void forcedRemovalGracefulRestartCompletesItOnceAtClose() throws Exception {
        Path directory = root.resolve("journal-u");
        Block blasted;
        try (Harness blocks = new Harness(plan(), directory)) {
            blasted = place(blocks, STONE_KEY, 2, 2);
            explode(blasted);
            assertEquals(Material.AIR, blasted.getType());
            blocks.stop();
            assertEquals(List.of("minecraft:gravel x1"), newDrops(blocks));
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(ContentBlockRuntime.Ownership.NONE, blocks.blocks.ownership(position(blasted)));
            assertTrue(newDrops(blocks).isEmpty());
        }
    }

    @Test
    void forcedRemovalInterruptedIsConflictedOrQuarantinedAndNeverDropsAgain() throws Exception {
        Path directory = root.resolve("journal-v");
        Block unrecorded;
        Block recorded;
        Block coalesced;
        Path beforeAnyWrite;
        Path crashed;
        try (Harness blocks = new Harness(plan(), directory)) {
            world.loadChunk(1, 0);
            unrecorded = place(blocks, STONE_KEY, 2, 2);
            // Ticket 14: in another chunk, so its pending removal is its own chunk's first snapshot of the tick.
            recorded = place(blocks, STONE_KEY, 24, 8);
            coalesced = place(blocks, STONE_KEY, 12, 12);
            explode(unrecorded);
            beforeAnyWrite = blocks.copy();
            explode(recorded);
            // Ticket 14: the first chunk was written this tick already: this removal joins its one snapshot of the next tick.
            explode(coalesced);
            blocks.io.runAll();
            // Both pending removals written this tick are durable now, the third still waits for the next tick's snapshot, and
            // the process dies before the next tick runs.
            crashed = blocks.copy();
            blocks.crash();
        }
        try (Harness blocks = new Harness(plan(), beforeAnyWrite)) {
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, unrecorded).reason());
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty());
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), crashed)) {
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(recorded)).orElseThrow().status());
            assertEquals(ContentBlockInstance.Status.REMOVING, blocks.blocks.at(position(unrecorded)).orElseThrow().status());
            // Its pending removal never reached the journal: committed on disk, gone in the world, so conflicted; nothing drops.
            assertEquals(ContentBlockReconciliation.Reason.MISSING, conflict(blocks, coalesced).reason());
            blocks.tick();
            assertTrue(newDrops(blocks).isEmpty(), "no removal is ever replayed into drops");
        }
    }

    // ---- Crash windows: slab merge.

    @Test
    void slabMergeGracefulRestartPutsBackTheSingleSlabOrKeepsTheDoubleOne() throws Exception {
        Path directory = root.resolve("journal-w");
        Block kept;
        Block merged;
        PlayerMock first = player(null);
        PlayerMock second = player(null);
        try (Harness blocks = new Harness(plan(), directory)) {
            kept = place(blocks, SLAB_KEY, 2, 2);
            merged = place(blocks, SLAB_KEY, 8, 8);
            first.getInventory().setItemInMainHand(blocks.stack(SLAB_KEY, 2));
            second.getInventory().setItemInMainHand(blocks.stack(SLAB_KEY, 2));
            click(first, kept, BlockFace.UP);
            click(second, merged, BlockFace.UP);
            // Ticket 14: two merges of one chunk in one tick: the second joins the chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.io.runAll();
            blocks.main.tasks.removeLast().run();
            blocks.stop();
        }
        try (Harness blocks = new Harness(plan(), directory)) {
            assertEquals(1, ContentBlockDoorSlabShapes.units(blocks.blocks.at(position(kept)).orElseThrow()));
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(kept)).orElseThrow().status());
            assertEquals(2, amount(first), "a merge that never happened consumes nothing");
            assertEquals(2, ContentBlockDoorSlabShapes.units(blocks.blocks.at(position(merged)).orElseThrow()));
            assertEquals(1, amount(second));
            assertTrue(blocks.blocks.events().at(position(kept)).isPresent());
            assertTrue(blocks.blocks.events().at(position(merged)).isPresent());
        }
    }

    @Test
    void slabMergeInterruptedIsQuarantinedWithTheSlabAsFoundAndNothingReplayed() throws Exception {
        Path directory = root.resolve("journal-x");
        Block single;
        Block doubled;
        PlayerMock first = player(null);
        PlayerMock second = player(null);
        Path crashed;
        try (Harness blocks = new Harness(plan(), directory)) {
            single = place(blocks, SLAB_KEY, 2, 2);
            doubled = place(blocks, SLAB_KEY, 8, 8);
            first.getInventory().setItemInMainHand(blocks.stack(SLAB_KEY, 2));
            second.getInventory().setItemInMainHand(blocks.stack(SLAB_KEY, 2));
            click(first, single, BlockFace.UP);
            click(second, doubled, BlockFace.UP);
            // Ticket 14: two merges of one chunk in one tick: the second joins the chunk's one snapshot of the next tick.
            blocks.main.runScheduled();
            blocks.io.runAll();
            blocks.main.tasks.removeLast().run();
            crashed = blocks.crash();
        }
        try (Harness blocks = new Harness(plan(), crashed)) {
            for (Block slab : List.of(single, doubled)) {
                ContentBlockInstance record = blocks.blocks.at(position(slab)).orElseThrow();
                assertEquals(ContentBlockInstance.Status.PENDING, record.status());
                assertEquals(2, ContentBlockDoorSlabShapes.units(record), "the merge's pending double record");
                assertEquals(ContentBlockRuntime.BreakCheck.Kind.DENIED, blocks.blocks.breakCheck(slab).kind());
            }
            assertTrue(single.getBlockData().getAsString().contains("type=bottom"), "never made double from the journal");
            assertTrue(doubled.getBlockData().getAsString().contains("type=double"), "never made single again");
            assertEquals(2, amount(first));
            assertEquals(1, amount(second), "consumed once, never refunded");
            List<Map<String, String>> seen = evidence(crashed, "pending").stream().map(this::observed).toList();
            assertTrue(seen.stream().anyMatch(cells -> cells.getOrDefault("2,64,2", "").contains("type=bottom")), seen.toString());
            assertTrue(seen.stream().anyMatch(cells -> cells.getOrDefault("8,64,8", "").contains("type=double")), seen.toString());
        }
    }

    // ---- Unload, journal failure and the status view.

    @Test
    void unloadEvictsAChunksCacheOnlyAfterItsPendingWorkIsHandled() throws Exception {
        Path directory = root.resolve("journal-y");
        try (Harness blocks = new Harness(plan(), directory)) {
            Block lantern = place(blocks, LANTERN_KEY, 2, 2);
            Block replaced = place(blocks, STONE_KEY, 8, 8);
            replaced.setType(Material.DIRT);
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.CONFLICTED, blocks.blocks.breakCheck(replaced).kind());
            use(player(null), lantern);
            assertEquals(ContentBlockInstance.Status.CHANGING, blocks.blocks.at(position(lantern)).orElseThrow().status());

            unload(0, 0);
            assertTrue(blocks.blocks.at(position(lantern)).isPresent(), "a change in flight keeps its chunk cached");
            blocks.settle();
            assertTrue(blocks.blocks.at(position(lantern)).isEmpty(), "evicted once the change ended and its write landed");

            world.loadChunk(0, 0);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(0, 0), false));
            blocks.settle();
            assertEquals(Optional.of("off"), blocks.blocks.at(position(lantern)).orElseThrow().state(), "the change never committed");
            assertEquals(ContentBlockReconciliation.Reason.REPLACED, conflict(blocks, replaced).reason(), "found by its load");
            assertEquals(1, blocks.blocks.health().conflicted());

            // Nothing pending: it leaves at once, and its conflict with it.
            unload(0, 0);
            assertTrue(blocks.blocks.at(position(replaced)).isEmpty());
            assertEquals(0, blocks.blocks.health().conflicted());
            world.loadChunk(0, 0);
        }

        // A chunk still being reconciled leaves at once: comparing writes nothing.
        Path large = root.resolve("journal-y2");
        List<JsonObject> records = new ArrayList<>();
        for (int index = 0; index < 100; index++) records.add(record(solid(16 + index % 16, 70, index / 16, Material.STONE), "committed",
            STONE_KEY, STONE_DATA));
        writeChunk(large, 1, 0, records);
        try (Harness blocks = new Harness(plan(), large)) {
            world.loadChunk(1, 0);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(1, 0), false));
            blocks.settle();
            assertEquals(68, blocks.blocks.reconciliation().reconciling());
            String before = Files.readString(blocks.journal.file(new ContentBlockInstance.Chunk(world.getUID(), 1, 0)));
            unload(1, 0);
            blocks.settle();
            assertEquals(0, blocks.blocks.reconciliation().reconciling());
            assertEquals(0, blocks.blocks.health().cached());
            assertEquals(before, Files.readString(blocks.journal.file(new ContentBlockInstance.Chunk(world.getUID(), 1, 0))));
        }
    }

    @Test
    void aJournalThatCannotWriteRefusesAdmissionsInItsChunkWhateverTheStatusAndRecoversOnItsRetry() throws Exception {
        world.loadChunk(1, 0);
        Path directory = root.resolve("journal-z");
        try (Harness blocks = new Harness(plan(), directory)) {
            Block lantern = place(blocks, LANTERN_KEY, 2, 2);
            Block replaced = place(blocks, STONE_KEY, 8, 8);
            replaced.setType(Material.DIRT);
            boolean[] broken = {true};
            blocks.journal.beforeWrite(chunk -> {
                if (broken[0] && chunk.x() == 0) throw new IllegalStateException("disk full");
            });

            // A state change whose changing record cannot be written: refused, restored, nothing in the world changed.
            use(player(null), lantern);
            blocks.settle();
            ContentBlockInstance off = blocks.blocks.at(position(lantern)).orElseThrow();
            assertEquals(ContentBlockInstance.Status.COMMITTED, off.status());
            assertEquals(Optional.of("off"), off.state());
            assertEquals(Material.AIR, lantern.getRelative(BlockFace.UP).getType());
            assertEquals("failing", blocks.blocks.health().state());
            assertEquals(1, blocks.blocks.health().failing());

            // Every admission into the failing chunk is refused, whatever it would record.
            PlayerMock placer = player(blocks.stack(STONE_KEY, 3));
            assertNotEquals(Event.Result.DENY, click(placer, solid(12, 63, 12, Material.STONE), BlockFace.UP).useInteractedBlock());
            assertOutcome(AbilityOutcome.INSUFFICIENT_RESOURCE, blocks.blocks.states().change(Request.set(player(null).getUniqueId(),
                position(lantern), LANTERN, 0, "on")));
            assertFalse(breaker().breakBlock(lantern), "a removal it could not record");
            assertFalse(breaker().breakBlock(replaced), "a conflict's closing it could not record");
            assertEquals(Material.DIRT, replaced.getType());
            assertTrue(call(new BlockPlaceEvent(replaced, replaced.getState(), world.getBlockAt(8, 63, 8), new ItemStack(Material.DIRT),
                player(null), true, EquipmentSlot.HAND)).isCancelled(), "nor a placement that would close it");
            assertEquals(3, amount(placer));
            // An unload keeps what exists only in memory.
            server.getPluginManager().callEvent(new ChunkUnloadEvent(world.getChunkAt(0, 0)));
            blocks.settle();
            assertTrue(blocks.blocks.at(position(lantern)).isPresent());
            // Every other chunk carries on.
            place(blocks, STONE_KEY, 20, 2);
            assertEquals(List.of("blocks chunk 0 0"), List.copyOf(blocks.blocks.report().failing().keySet()));
            assertTrue(blocks.blocks.report().failing().get("blocks chunk 0 0").contains("disk full"));

            broken[0] = false;
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals("ready", blocks.blocks.health().state());
            use(player(null), lantern);
            blocks.settle();
            assertEquals(Optional.of("on"), blocks.blocks.at(position(lantern)).orElseThrow().state());
        }

        // Reconciliation's own record change (a released light cell) is written like any other, and fails like any other.
        Path released = root.resolve("journal-z2");
        Block glow = solid(4, 64, 4, Material.STONE);
        Block dark = world.getBlockAt(4, 65, 4);
        dark.setType(Material.AIR);
        JsonObject lit = record(glow, "committed", GLOW_KEY, STONE_DATA);
        lit.add("light", light(12, dark));
        writeChunk(released, 0, 0, List.of(lit));
        try (Harness blocks = new Harness(plan(), released, false)) {
            boolean[] broken = {true};
            blocks.journal.beforeWrite(chunk -> { if (broken[0]) throw new IllegalStateException("disk full"); });
            blocks.start();
            assertTrue(blocks.blocks.at(position(glow)).orElseThrow().light().isEmpty());
            assertEquals("failing", blocks.blocks.health().state());
            assertEquals(1, lightCells(journalRecord(released, glow)).size(), "disk still lists it");
            broken[0] = false;
            blocks.main.runScheduled();
            blocks.settle();
            assertEquals("ready", blocks.blocks.health().state());
            assertTrue(lightCells(journalRecord(released, glow)).isEmpty());
            assertEquals(Material.AIR, dark.getType(), "never relit");
        }
    }

    @Test
    void theOperatorStatusViewReportsCachedPendingConflictedQuarantinedAndFailingCounts() throws Exception {
        Map<String, String> conflicts = new LinkedHashMap<>();
        for (int index = 0; index < 12; index++) conflicts.put("blocks " + index + " 64 0", "missing (" + STONE_KEY + "), found minecraft:air");
        var lines = ContentBlockStatusCommand.render(new ContentBlockRuntime.Report(
            new ContentBlockRuntime.Health("failing", 40, 3, 1, 3, 12), 5, 2,
            List.of(new ContentBlockReconciliation.TickReport(7, 32, 1_250_000)), conflicts,
            Map.of("blocks chunk 1 0", "quarantined: malformed"), Map.of("blocks 2 64 2", "pending, found minecraft:air",
                "blocks 3 64 3", "removing, found minecraft:stone"), Map.of("blocks chunk 0 0", "write failed: disk full")));
        List<String> text = lines.stream().map(line -> line.label() + " " + line.value()).toList();
        assertTrue(text.contains("Journal failing"), text.toString());
        assertTrue(text.contains("Cached records 40"));
        assertTrue(text.contains("Pending operations 3"));
        assertTrue(text.contains("Reconciling 5 instance(s) queued, 2 waiting for a plan that places them"));
        assertTrue(text.contains("Last reconciliation tick 32 instance(s) in 1.250 ms"));
        assertTrue(text.contains("Conflicted 12"));
        assertTrue(text.contains("  blocks 0 64 0 missing (" + STONE_KEY + "), found minecraft:air"));
        assertTrue(text.contains("  … 2 more"), "a long list is cut at ten");
        assertTrue(text.contains("Quarantined chunks 1"));
        assertTrue(text.contains("Interrupted records 2"));
        assertTrue(text.contains("Failing chunks 1"));
        assertTrue(text.contains("  blocks chunk 0 0 write failed: disk full"));
        assertTrue(text.contains("Conflict policy " + ContentBlockStatusCommand.CONFLICT_POLICY));
        assertTrue(text.contains("Crash policy " + ContentBlockStatusCommand.CRASH_POLICY));
        assertTrue(text.contains("Unreadable chunk policy " + ContentBlockStatusCommand.UNREADABLE_POLICY));

        // The live report, from one of each.
        world.loadChunk(1, 0);
        Path directory = root.resolve("journal-status");
        Block missing = world.getBlockAt(2, 64, 2);
        Block pending = world.getBlockAt(6, 64, 6);
        writeChunk(directory, 0, 0, List.of(record(missing, "committed", STONE_KEY, STONE_DATA), record(pending, "pending", STONE_KEY, STONE_DATA)));
        Path malformed = directory.resolve("journal").resolve(world.getUID().toString()).resolve("1_0.json");
        Files.writeString(malformed, "{not json");
        try (Harness blocks = new Harness(plan(), directory)) {
            // A placement whose reservation cannot be written: released with the item kept, and its chunk left failing.
            blocks.journal.beforeWrite(chunk -> { if (chunk.x() == 0) throw new IllegalStateException("disk full"); });
            PlayerMock placer = player(blocks.stack(STONE_KEY, 1));
            click(placer, solid(10, 63, 10, Material.STONE), BlockFace.UP);
            blocks.settle();
            var report = blocks.blocks.report();
            assertEquals(new ContentBlockRuntime.Health("failing (1 unreadable chunk(s) guarding active backing materials only)",
                2, 0, 1, 2, 1), report.health());
            assertEquals(Map.of("blocks 2 64 2", "missing (" + STONE_KEY + "), found minecraft:air"), report.conflicted());
            assertEquals(Map.of("blocks 6 64 6", "pending, found minecraft:air"), report.interrupted());
            assertEquals(Set.of("blocks chunk 1 0"), report.quarantined().keySet());
            assertEquals(Set.of("blocks chunk 0 0"), report.failing().keySet());
            assertEquals(1, amount(placer), "refused with the item kept");
        }
    }

    // ---- Harness.

    /** The runtime with its three listeners, its journal on a queue of disk work and a queue of later ticks, both driven here. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final QueuedMain main = new QueuedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final Path directory;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final List<Listener> listeners;
        private boolean registered = true;
        private boolean crashed;

        Harness(ContentPlan plan, Path directory) { this(plan, directory, true); }

        Harness(ContentPlan plan, Path directory, boolean start) {
            this.directory = directory;
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(directory, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            // settle() never ticks, so work the 2 ms time target put off would never run; only the change ceiling should.
            // Tests measuring the time target on purpose (see below) override this before start().
            blocks.budget().useClock(() -> 0L);
            listeners = List.of(new BukkitContentBlockListener(blocks), new BukkitContentBlockSupportListener(blocks),
                new BukkitContentBlockLightListener(blocks));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, plugin));
            if (start) start();
        }

        void start() {
            blocks.start();
            settle();
        }

        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        /** A later tick: what was scheduled runs, then whatever it queued settles. */
        void tick() {
            main.runScheduled();
            settle();
        }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        /** A graceful stop: Content closes, and the journal drains everything queued. */
        void stop() {
            blocks.close();
            settle();
            assertTrue(journal.drainForShutdown(Duration.ZERO).clean(), "drained");
            unregister();
        }

        /** The journal's directory as it is on disk now, copied: what a crash at this moment leaves. */
        Path copy() {
            Path copy = root.resolve("crash-" + UUID.randomUUID());
            try (var walk = Files.walk(directory)) {
                for (Path path : walk.toList()) {
                    Path target = copy.resolve(directory.relativize(path).toString());
                    if (Files.isDirectory(path)) Files.createDirectories(target);
                    else Files.copy(path, target, StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (IOException failure) {
                throw new UncheckedIOException(failure);
            }
            return copy;
        }

        /** The process dies now: what reached disk stays (the copy), and nothing of this runtime ever runs again. */
        Path crash() {
            crashed = true;
            unregister();
            return copy();
        }

        private void unregister() {
            if (!registered) return;
            registered = false;
            listeners.forEach(HandlerList::unregisterAll);
        }

        @Override public void close() {
            unregister();
            if (crashed) return;
            journal.retire();
            io.runAll();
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

    /** Work handed to the server thread waits in {@code tasks}; work scheduled for a later tick waits apart, until {@link #runScheduled}. */
    private static final class QueuedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        final List<Runnable> scheduled = new ArrayList<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            scheduled.add(task);
            return () -> scheduled.remove(task);
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
        void runScheduled() {
            List<Runnable> due = List.copyOf(scheduled);
            scheduled.clear();
            due.forEach(Runnable::run);
        }
    }

    /** Paper makes a drop's {@code Item} without adding it; MockBukkit cannot add one later. This world does both. */
    private final class DropWorld extends WorldMock {
        @Override public <T extends org.bukkit.entity.Entity> T createEntity(Location location, Class<T> type) {
            if (type != Item.class) return super.createEntity(location, type);
            ItemEntityMock item = new ItemEntityMock(server, UUID.randomUUID(), new ItemStack(Material.STONE));
            item.setLocation(location);
            return type.cast(item);
        }

        @Override public <T extends org.bukkit.entity.Entity> T addEntity(T entity) {
            server.registerEntity((EntityMock) entity);
            return entity;
        }
    }

    // ---- Helpers.

    /** Every Item under its own key, each carrying the one block profile its config gives it. */
    private static ContentPlan plan() throws Exception {
        Map<String, String> configs = new LinkedHashMap<>();
        configs.put(STONE_KEY, STONE);
        configs.put(GLOW_KEY, ContentBlockStatesTest.GLOWING);
        configs.put(LANTERN_KEY, ContentBlockStatesTest.LANTERN);
        configs.put(STRING_KEY, ContentBlockSupportShapesTest.STRING);
        configs.put(DOOR_KEY, ContentBlockDoorSlabShapesTest.DOOR);
        configs.put(SLAB_KEY, ContentBlockDoorSlabShapesTest.SLAB);
        Map<String, ContentPlan.ItemDefinition> items = new LinkedHashMap<>();
        String hash = null;
        for (var entry : configs.entrySet()) {
            ContentPlan parsed = ContentBlockProfileContractTest.parseWithTags(ContentBlockProfileContractTest.blockItem(entry.getValue()));
            ContentPlan.ItemDefinition base = parsed.items().get("theatron:lightning_sword");
            hash = parsed.presentationInputHash();
            items.put(entry.getKey(), new ContentPlan.ItemDefinition(entry.getKey(), base.carrierMaterial(), base.presentation(),
                base.components(), base.capabilities(), base.persistentData()));
        }
        return new ContentPlan(hash, items, Map.of());
    }

    /** Placed as a player places it on a stone support at ({@code x}, 63, {@code z}), committed: the cell at y 64. */
    private Block place(Harness blocks, String key, int x, int z) {
        Block support = solid(x, 63, z, Material.STONE);
        world.getBlockAt(x, 64, z).setType(Material.AIR);
        click(player(blocks.stack(key, 1)), support, BlockFace.UP);
        blocks.settle();
        Block placed = world.getBlockAt(x, 64, z);
        assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(placed)).orElseThrow().status(), key);
        return placed;
    }

    /** A vanilla placement takes the first light cell of {@code glow}: its record lets it go on the next tick. */
    private Block fillLightCell(Harness blocks, Block glow) {
        Block cell = block(blocks.blocks.at(position(glow)).orElseThrow().light().cells().get(0));
        assertEquals(Material.LIGHT, cell.getType());
        BlockPlaceEvent placed = new BlockPlaceEvent(cell, cell.getState(), glow, new ItemStack(Material.COBBLESTONE), player(null), true,
            EquipmentSlot.HAND);
        cell.setType(Material.COBBLESTONE);
        assertFalse(call(placed).isCancelled(), "a light cell is never guarded");
        return cell;
    }

    /** Unloads a chunk and announces it as Paper does; the event names the chunk taken before, so nothing loads it again. */
    private void unload(int chunkX, int chunkZ) {
        org.bukkit.Chunk chunk = world.getChunkAt(chunkX, chunkZ);
        world.unloadChunk(chunkX, chunkZ);
        server.getPluginManager().callEvent(new ChunkUnloadEvent(chunk));
    }

    private void explode(Block block) {
        EntityExplodeEvent explosion = call(new EntityExplodeEvent(player(null), block.getLocation(), new ArrayList<>(List.of(block)), 4,
            ExplosionResult.DESTROY));
        assertEquals(List.of(block), explosion.blockList(), "not blast resistant: it goes");
    }

    private static ContentBlockReconciliation.Conflict conflict(Harness blocks, Block cell) {
        ContentBlockInstance record = blocks.blocks.at(position(cell)).orElseThrow();
        return blocks.blocks.reconciliation().conflict(record.instanceId()).orElseThrow(() -> new AssertionError("not conflicted: " + cell));
    }

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, 5, 0.5, 180, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    /** A survival player breaking with a stick (MockBukkit's empty hand has no item meta to ask about enchantments). */
    private PlayerMock breaker() { return player(new ItemStack(Material.STICK)); }

    private PlayerInteractEvent click(Player player, Block clicked, BlockFace face) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), clicked, face,
            EquipmentSlot.HAND, CENTRE_TOP));
    }

    /** A right click with an empty hand: a lantern's binding toggles it. */
    private void use(Player player, Block clicked) {
        call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, null, clicked, BlockFace.UP, EquipmentSlot.HAND));
    }

    private List<Boolean> monitorBreaks() {
        List<Boolean> seen = new ArrayList<>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR)
            public void on(BlockBreakEvent event) { if (!event.isCancelled()) seen.add(event.isDropItems()); }
        }, plugin);
        return seen;
    }

    private Block solid(int x, int y, int z, Material material) {
        Block block = world.getBlockAt(x, y, z);
        block.setType(material);
        return block;
    }

    private Block block(BlockPosition at) { return world.getBlockAt(at.x(), at.y(), at.z()); }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    /** The items dropped since the last call, as {@code key xAmount}, sorted. */
    private List<String> newDrops(Harness blocks) {
        List<String> found = new ArrayList<>();
        for (Item item : world.getEntitiesByClass(Item.class)) {
            if (!counted.add(item.getUniqueId())) continue;
            ItemStack stack = item.getItemStack();
            String key = blocks.items.itemKey(stack);
            found.add((key != null ? key : stack.getType().getKey().toString()) + " x" + stack.getAmount());
        }
        Collections.sort(found);
        return found;
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static void assertOutcome(AbilityOutcome expected, EffectOperation<Changed> operation) {
        Changed changed = operation.getCompletion().toCompletableFuture().getNow(null);
        assertNotNull(changed, "completed");
        assertEquals(expected, changed.outcome(), changed.detail());
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    private static ContentBlockInstance.Chunk chunk(Block block) { return ContentBlockInstance.Chunk.of(position(block)); }

    private static String key(String data) { return data == null ? null : data.replaceAll("\\[.*", ""); }

    // ---- The journal on disk.

    private List<JsonObject> journalRecords(Path directory, int chunkX, int chunkZ) throws IOException {
        Path file = directory.resolve("journal").resolve(world.getUID().toString()).resolve(chunkX + "_" + chunkZ + ".json");
        if (!Files.exists(file)) return List.of();
        List<JsonObject> records = new ArrayList<>();
        JsonParser.parseString(Files.readString(file)).getAsJsonObject().getAsJsonArray("records")
            .forEach(entry -> records.add(entry.getAsJsonObject()));
        return records;
    }

    private List<BlockPosition> journalPositions(Path directory, Block inChunk) throws IOException {
        return journalRecords(directory, inChunk.getX() >> 4, inChunk.getZ() >> 4).stream()
            .map(entry -> new BlockPosition(world.getUID(), entry.get("x").getAsInt(), entry.get("y").getAsInt(), entry.get("z").getAsInt()))
            .toList();
    }

    private JsonObject journalRecord(Path directory, Block block) throws IOException {
        return journalRecords(directory, block.getX() >> 4, block.getZ() >> 4).stream()
            .filter(entry -> entry.get("x").getAsInt() == block.getX() && entry.get("y").getAsInt() == block.getY()
                && entry.get("z").getAsInt() == block.getZ())
            .findFirst().orElseThrow(() -> new AssertionError("no record for " + block));
    }

    private List<BlockPosition> lightCells(JsonObject record) {
        List<BlockPosition> cells = new ArrayList<>();
        record.getAsJsonObject("light").getAsJsonArray("cells").forEach(entry -> {
            JsonObject at = entry.getAsJsonObject();
            cells.add(new BlockPosition(world.getUID(), at.get("x").getAsInt(), at.get("y").getAsInt(), at.get("z").getAsInt()));
        });
        return cells;
    }

    /** The evidence files of this status in the journal's quarantine. */
    private static List<JsonObject> evidence(Path directory, String status) throws IOException {
        Path quarantine = directory.resolve("quarantine");
        if (!Files.isDirectory(quarantine)) return List.of();
        List<JsonObject> found = new ArrayList<>();
        try (var files = Files.list(quarantine)) {
            for (Path file : files.filter(path -> path.getFileName().toString().endsWith("." + status + ".json")).toList()) {
                found.add(JsonParser.parseString(Files.readString(file)).getAsJsonObject());
            }
        }
        return found;
    }

    /** An evidence file's observed cells, as {@code "x,y,z" -> native state}. */
    private Map<String, String> observed(JsonObject evidence) {
        Map<String, String> cells = new LinkedHashMap<>();
        evidence.getAsJsonArray("observed").forEach(entry -> {
            JsonObject cell = entry.getAsJsonObject();
            cells.put(cell.get("x").getAsInt() + "," + cell.get("y").getAsInt() + "," + cell.get("z").getAsInt(),
                cell.get("block").getAsString());
        });
        return cells;
    }

    /** A schema 2 record of {@code key} at {@code block}, its own root, without a state or light. */
    private JsonObject record(Block block, String status, String key, String fingerprint) {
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
        record.addProperty("itemKey", key);
        record.addProperty("profileRevision", "c".repeat(64));
        record.addProperty("stateRevision", 0);
        record.addProperty("fingerprint", fingerprint);
        record.addProperty("status", status);
        record.add("state", JsonNull.INSTANCE);
        record.add("light", light(0));
        return record;
    }

    private static JsonObject light(int level, Block... cells) {
        JsonObject light = new JsonObject();
        light.addProperty("level", level);
        JsonArray listed = new JsonArray();
        for (Block cell : cells) {
            JsonObject at = new JsonObject();
            at.addProperty("x", cell.getX());
            at.addProperty("y", cell.getY());
            at.addProperty("z", cell.getZ());
            listed.add(at);
        }
        light.add("cells", listed);
        return light;
    }

    private void writeChunk(Path directory, int chunkX, int chunkZ, List<JsonObject> records) throws IOException {
        JsonObject file = new JsonObject();
        file.addProperty("schemaVersion", FileContentBlockJournal.SCHEMA_VERSION);
        file.addProperty("worldId", world.getUID().toString());
        file.addProperty("chunkX", chunkX);
        file.addProperty("chunkZ", chunkZ);
        JsonArray entries = new JsonArray();
        records.forEach(entries::add);
        file.add("records", entries);
        Path target = directory.resolve("journal").resolve(world.getUID().toString()).resolve(chunkX + "_" + chunkZ + ".json");
        Files.createDirectories(target.getParent());
        Files.writeString(target, CanonicalJson.serialize(file));
    }
}
