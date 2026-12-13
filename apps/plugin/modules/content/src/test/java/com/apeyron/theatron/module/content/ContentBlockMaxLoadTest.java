package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Changed;
import com.apeyron.theatron.api.content.CustomBlockStateContract.Request;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.module.world.BlockOperationJobs;
import com.apeyron.theatron.module.world.WorldBlockOperationsRuntime;
import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.ExplosionResult;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Item;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.Plugin;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.EntityMock;
import org.mockbukkit.mockbukkit.entity.ItemEntityMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Sprint 134 Tickets 13 and 14: custom blocks at their declared caps. Sixteen loaded chunks hold 4,096 cached cells (the cache
 * bound) of four profiles: lanterns whose states give light, glowing stones with a light cell each, strings standing on vanilla
 * stone and plain stones. Every scheduled system then runs at its bound, alone and all together, drawing from Content's one
 * per-tick budget (Ticket 14: 32 changes a tick against a 2 ms target, {@link ContentBlockBudget}): chunk reconciliation, support
 * loss, light retirement, the completion of a force's removals and of breaks, and state-change commits, beside World's own
 * {@code BlockOperationJobs} mining an area of instances. Admission beyond 4,096 cells or 256 pending journal operations is
 * refused with every item kept, one explosion never takes more than the journal can record, and one chunk is snapshotted once a
 * tick however many of its records changed.
 *
 * <p>Disk work runs on a queue this test drives and is not timed: it is the durable executor's, never the server thread's. The
 * harness ticks as Paper does: the journal results handed back since the last tick, then the scheduled work, each timed and
 * summed; what a tick queues for disk comes back at the start of the next. Every assertion is deterministic: the budget reads a
 * scripted clock wherever an assertion depends on how much a tick holds (only the change ceiling ends a tick, or every unit
 * measures a fixed time). The {@code MAX-LOAD} lines print real server-thread time: MockBukkit's on a developer machine, not
 * Paper's; Sprint 135 measures real Paper.
 */
@org.junit.jupiter.api.Timeout(600)
final class ContentBlockMaxLoadTest {
    private static final Logger LOGGER = Logger.getLogger("content-block-max-load-test");
    private static final String STONE_KEY = "theatron:marble";
    private static final String LANTERN_KEY = "theatron:lantern";
    private static final String GLOW_KEY = "theatron:glowstone_brick";
    private static final String STRING_KEY = "theatron:silk_thread";
    private static final RuntimeResourceReference LANTERN = new RuntimeResourceReference("theatron:item", LANTERN_KEY);
    private static final String MINING = "theatron:farming.area-mining";
    /** A full custom stone dropping one gravel when broken without a rule. */
    private static final String STONE = ContentBlockProfileContractTest.breaking("[]", ContentBlockProfileContractTest.FALLBACK);
    private static final String STONE_DATA = "minecraft:stone";
    private static final Vector CENTRE_TOP = new Vector(0.5, 1, 0.5);
    private static final int Y = 70;
    /** Chunk indexes, row by row over the 4 × 4 loaded chunks from (0, 0); every other chunk holds 256 stones. */
    private static final int LANTERNS = 0, GLOWS = 1, STRINGS = 2, LAST_LANTERN = 3;
    /** Chunks whose centre cell the miner broke natively (air): their 256th record is a stone two cells up in a corner. */
    private static final List<Integer> MINED = List.of(9, 10);
    private static final int CELLS = 4_096;
    /** The budget's clock never moves: only the change ceiling ends a tick, whatever the machine. */
    private static final LongSupplier COUNT_ONLY = () -> 0L;

    @TempDir Path root;
    private ServerMock server;
    private Plugin plugin;
    private WorldMock world;
    private int players;
    private final Set<UUID> counted = new HashSet<>();

    @BeforeEach void startServer() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBlockMaxLoad");
        world = new DropWorld();
        world.setName("load");
        server.addWorld(world);
        for (int x = 0; x < 4; x++) for (int z = 0; z < 4; z++) world.loadChunk(x, z);
        // Beside them, a loaded chunk without records: where a placement beyond the cache is tried.
        world.loadChunk(4, 0);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    /** One tick as measured: server-thread time, and the instances reconciliation compared in it. */
    private record Tick(long nanos, int reconciled, long reconciliationNanos) {}

    // ---- The cache bound.

    @Test
    void fourThousandNinetySixCachedCellsReconcileThirtyTwoATickAndAPlacementBeyondThemIsRefusedWithTheItemKept() throws Exception {
        Path directory = root.resolve("journal");
        ContentPlan plan = plan(true);
        writeWorld(plan, directory);
        // A chunk with a record that loads only once the cache is full: its record cannot fit.
        Block beyond = world.getBlockAt(5 * 16 + 2, Y, 2);
        beyond.setType(Material.STONE);
        writeChunk(directory, 5, 0, List.of(record(beyond, STONE_KEY, STONE_DATA, null, 0)));
        if (world.isChunkLoaded(5, 0)) world.unloadChunk(5, 0);

        try (Harness blocks = new Harness(plan, directory)) {
            // Ticket 14: the change ceiling alone ends each tick, so the tick count is exact on any machine (with the budget
            // reading the wall clock, a slow loading tick once ended a tick early: 129 ticks, not 128); the times are real.
            blocks.blocks.budget().useClock(COUNT_ONLY);
            List<Tick> ticks = reconcileAll(blocks);
            assertEquals(new ContentBlockRuntime.Health("ready", CELLS, 0, 0, 0, 0, 0), blocks.blocks.health());
            assertEquals(0, blocks.blocks.reconciliation().waiting());
            assertEquals(CELLS, ticks.stream().mapToInt(Tick::reconciled).sum(), "every instance compared once");
            assertTrue(ticks.stream().allMatch(tick -> tick.reconciled() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK), ticks.toString());
            assertEquals(CELLS / WorldBlockOperationsContract.MUTATIONS_PER_TICK, ticks.stream().filter(tick -> tick.reconciled() > 0).count());
            for (int index = 0; index < 16; index++) {
                Block corner = index == STRINGS ? cell(index, 0).getRelative(BlockFace.UP) : cell(index, 0);
                assertTrue(blocks.blocks.events().at(position(corner)).isPresent(), "chunk " + index + " resumed");
            }
            report("startup: 4,096 cached cells reconciled", ticks);
            report("startup: the loading tick (16 chunks' 4,096 records installed, the first 32 compared)", ticks.subList(0, 1));
            report("startup: the ticks after it", ticks.subList(1, ticks.size()));

            // Loaded now, the chunk whose record does not fit stays unread and guarded, never vanilla.
            world.loadChunk(5, 0);
            server.getPluginManager().callEvent(new ChunkLoadEvent(world.getChunkAt(5, 0), false));
            blocks.settle();
            assertEquals(ContentBlockRuntime.Ownership.LOADING, blocks.blocks.ownership(position(beyond)));
            assertTrue(call(new BlockFadeEvent(beyond, beyond.getState())).isCancelled());
            assertEquals(CELLS, blocks.blocks.health().cached());

            // A placement beyond the cache: refused at the click, nothing reserved, the item kept.
            PlayerMock placer = player(blocks.stack(STONE_KEY, 3));
            Block support = world.getBlockAt(4 * 16 + 2, Y, 2);
            support.setType(Material.STONE);
            PlayerInteractEvent refused = click(placer, support);
            assertEquals(Event.Result.DENY, refused.useItemInHand(), "the carrier never places natively");
            assertEquals(0, blocks.blocks.health().pending(), "nothing reserved");
            blocks.tick();
            assertEquals(Material.AIR, support.getRelative(BlockFace.UP).getType());
            assertEquals(3, amount(placer), "the item kept");
        }
    }

    // ---- The pending-operation bound.

    @Test
    void atTwoHundredFiftySixPendingOperationsEveryAdmissionIsRefusedWithItemsKeptAndOneExplosionNeverTakesMore() throws Exception {
        try (Harness blocks = full(COUNT_ONLY)) {
            UUID requester = player(null).getUniqueId();
            // One explosion over 300 instances: 256 go, the journal's last operation; the 44 beyond stay exactly as placed.
            List<Block> reached = new ArrayList<>(cells(4, 256));
            reached.addAll(cells(5, 44));
            EntityExplodeEvent blast = new EntityExplodeEvent(player(null), reached.get(0).getLocation(), new ArrayList<>(reached), 4,
                ExplosionResult.DESTROY);
            long snapshots = blocks.blocks.snapshotsTaken();
            long blastNanos = timed(() -> call(blast));
            long blastSnapshots = blocks.blocks.snapshotsTaken() - snapshots;
            assertEquals(reached.subList(0, 256), blast.blockList(), "exactly the operations the journal has left");
            assertEquals(1, blastSnapshots, "Ticket 14: 256 removals of one chunk accepted in one event are one snapshot of it");
            for (Block standing : reached.subList(256, 300)) {
                assertEquals(Material.STONE, standing.getType());
                assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(standing)).orElseThrow().status());
            }
            assertEquals(ContentBlockRuntime.MAX_PENDING_OPERATIONS, blocks.blocks.health().pending());

            // At the bound every further admission is refused and nothing is consumed, dropped or changed.
            PlayerMock placer = player(blocks.stack(STONE_KEY, 2));
            Block support = world.getBlockAt(4 * 16 + 6, Y, 6);
            support.setType(Material.STONE);
            assertEquals(Event.Result.DENY, click(placer, support).useItemInHand());
            assertEquals(ContentBlockRuntime.MAX_PENDING_OPERATIONS, blocks.blocks.health().pending(), "nothing reserved");
            assertOutcome(AbilityOutcome.INSUFFICIENT_RESOURCE, blocks.blocks.states().change(Request.set(requester,
                position(cell(LANTERNS, 0)), LANTERN, 0, "on")));
            Block standing = reached.get(299);
            assertFalse(digger(new ItemStack(Material.STICK)).breakBlock(standing), "a player's break is denied");
            assertTrue(call(new EntityExplodeEvent(player(null), standing.getLocation(), new ArrayList<>(List.of(standing)), 4,
                ExplosionResult.DESTROY)).blockList().isEmpty(), "another force is refused");

            // Ticket 14: the explosion's 256 removals complete at their turn in the shared budget, 32 a tick (the change ceiling).
            List<Tick> forcedTicks = new ArrayList<>();
            List<Integer> completed = new ArrayList<>();
            for (int tick = 0; tick < 40 && blocks.blocks.physics().pending() > 0; tick++) {
                int before = blocks.blocks.physics().pending();
                forcedTicks.add(blocks.measure());
                completed.add(before - blocks.blocks.physics().pending());
            }
            assertEquals(Collections.nCopies(8, WorldBlockOperationsContract.MUTATIONS_PER_TICK), completed);
            blocks.settle();
            assertEquals(Map.of("minecraft:gravel", 256), newDrops(blocks), "one fallback per removed instance, nothing else");
            assertEquals(CELLS - 256, blocks.blocks.health().cached());
            assertEquals(0, blocks.blocks.health().pending());
            assertEquals(Material.STONE, standing.getType());
            assertEquals(Material.AIR, support.getRelative(BlockFace.UP).getType());
            assertEquals(2, amount(placer), "the item kept");

            // 256 state changes admitted at once: the 257th is refused, and the commits run at their turn, at most 32 a tick.
            List<EffectOperation<Changed>> changes = new ArrayList<>();
            long admitted = blocks.blocks.snapshotsTaken();
            long admitNanos = timed(() -> {
                for (Block lantern : cells(LANTERNS, 256))
                    changes.add(blocks.blocks.states().change(Request.set(requester, position(lantern), LANTERN, 0, "on")));
            });
            assertEquals(1, blocks.blocks.snapshotsTaken() - admitted,
                "Ticket 14: 256 changes of one chunk in one tick are one snapshot now, the rest one more on the next tick");
            assertEquals(ContentBlockRuntime.MAX_PENDING_OPERATIONS, blocks.blocks.health().pending());
            assertOutcome(AbilityOutcome.INSUFFICIENT_RESOURCE, blocks.blocks.states().change(Request.set(requester,
                position(world.getBlockAt(LAST_LANTERN * 16 + 15, Y, 15)), LANTERN, 0, "on")));
            PlayerMock second = player(blocks.stack(STONE_KEY, 1));
            assertEquals(Event.Result.DENY, click(second, support).useItemInHand());
            assertEquals(ContentBlockRuntime.MAX_PENDING_OPERATIONS, blocks.blocks.health().pending(), "nothing reserved");
            List<Tick> commitTicks = new ArrayList<>();
            List<Integer> committed = new ArrayList<>();
            for (int tick = 0; tick < 40 && done(changes) < changes.size(); tick++) {
                int before = done(changes);
                commitTicks.add(blocks.measure());
                committed.add(done(changes) - before);
            }
            assertTrue(committed.stream().allMatch(count -> count <= WorldBlockOperationsContract.MUTATIONS_PER_TICK), committed.toString());
            for (EffectOperation<Changed> change : changes) assertOutcome(AbilityOutcome.APPLIED, change);
            int lit = lights(LANTERNS);
            assertTrue(lit >= 256, "every lantern lit at least one cell: " + lit);
            blocks.settle();
            assertEquals(0, blocks.blocks.health().pending());
            assertEquals(1, amount(second), "the item kept");

            // Ticket 14: one chunk's records replaced 256 times in one tick are one snapshot now and one on the next tick (before: 256).
            List<ContentBlockInstance> lanterns = cells(LANTERNS, 256).stream().map(cell -> blocks.blocks.at(position(cell)).orElseThrow()).toList();
            long replaced = blocks.blocks.snapshotsTaken();
            long replaceNanos = timed(() -> lanterns.forEach(record -> assertTrue(blocks.blocks.replace(record, record.withLight(record.light())))));
            assertEquals(1, blocks.blocks.snapshotsTaken() - replaced, "one snapshot inside the calls");
            blocks.tick();
            assertEquals(2, blocks.blocks.snapshotsTaken() - replaced, "and one for all the others, on the next tick");
            blocks.settle();

            System.out.printf("MAX-LOAD 256 records of one 256-record chunk replaced in one tick: %d snapshot(s) inside the calls in %d µs"
                + " (before Ticket 14: 256 snapshots)%n", 1, replaceNanos / 1_000);
            System.out.printf("MAX-LOAD explosion over 300 instances at 0 pending: 256 accepted inside the event in %d µs, %d journal"
                + " snapshot(s)%n", blastNanos / 1_000, blastSnapshots);
            System.out.printf("MAX-LOAD forced removals: 256 completed over %d ticks, %s a tick; server thread per tick max %d µs%n",
                forcedTicks.size(), completed, maxNanos(forcedTicks) / 1_000);
            System.out.printf("MAX-LOAD state changes: 256 admitted in %d µs; 256 commits (%d light cells) over %d ticks, %s a tick;"
                + " server thread per tick max %d µs%n", admitNanos / 1_000, lit, commitTicks.size(), committed, maxNanos(commitTicks) / 1_000);
            assertCeiling(blocks);
        }
    }

    // ---- Every per-tick system at its bound, alone and together, measured on the real clock.

    @Test
    void everyPerTickSystemIsMeasuredAtItsBoundAloneAndAllTogetherInOneTickAgainstTheSharedTarget() throws Exception {
        try (Harness blocks = full(System::nanoTime)) {
            // Light retirement: a publication without the glowing Item takes its 256 light cells while reconciliation compares
            // (and retires) its 256 instances, both from one budget.
            blocks.active.activate(plan(false));
            long publication = timed(blocks.blocks::afterPublication);
            List<Tick> retiring = new ArrayList<>();
            List<Integer> cleared = new ArrayList<>();
            for (int tick = 0; tick < 200 && (lights(GLOWS) > 0 || blocks.blocks.reconciliation().reconciling() > 0); tick++) {
                int before = lights(GLOWS);
                retiring.add(blocks.measure());
                cleared.add(before - lights(GLOWS));
            }
            assertEquals(0, lights(GLOWS));
            assertTrue(cleared.stream().allMatch(count -> count <= WorldBlockOperationsContract.MUTATIONS_PER_TICK), cleared.toString());
            assertEquals(256, blocks.blocks.reconciliation().retiredCount());
            assertEquals(CELLS, blocks.blocks.health().cached(), "retired, never removed");
            System.out.printf("MAX-LOAD publication over 4,096 cached cells: %d µs; light cells cleared per tick %s%n", publication / 1_000, cleared);
            report("light retirement with reconciliation retiring, one budget", retiring);

            // Support loss: 64 supports broken in one tick; their strings go at most 32 a tick, as the budget allows.
            Digger breaker = digger(new ItemStack(Material.STICK));
            List<Block> supports = cells(STRINGS, 64);
            long breaking = timed(() -> supports.forEach(breaker::breakBlock));
            List<Tick> losing = new ArrayList<>();
            List<Integer> removed = new ArrayList<>();
            for (int tick = 0; tick < 40 && strings() > 256 - 64; tick++) {
                int before = strings();
                losing.add(blocks.measure());
                removed.add(before - strings());
            }
            assertEquals(256 - 64, strings());
            assertTrue(removed.stream().allMatch(count -> count <= WorldBlockOperationsContract.MUTATIONS_PER_TICK), removed.toString());
            assertEquals(Map.of("minecraft:feather", 128), newDrops(blocks));
            System.out.printf("MAX-LOAD 64 support breaks inside their events: %d µs; strings removed per tick %s%n", breaking / 1_000, removed);
            report("support loss", losing);

            List<BlockOperationJobs.TickReport> jobTicks = new ArrayList<>();
            WorldBlockOperationsRuntime mining = new WorldBlockOperationsRuntime(blocks.main, server::getPlayer, server::getWorld,
                server::isPrimaryThread, System::nanoTime, (cell, tool) -> true, jobTicks::add);
            server.getPluginManager().registerEvents(mining, plugin);
            try {
                // World's area mining over 80 instances: its own budget's 32 changes a tick, each a real break Content accepts and
                // completes from Content's budget on a later tick.
                CompletableFuture<WorldBlockOperationsContract.Outcome> area = mine(mining, MINED.get(0));
                List<Tick> mined = new ArrayList<>();
                for (int tick = 0; tick < 30 && (!area.isDone() || blocks.blocks.health().pending() > 0); tick++) mined.add(blocks.measure());
                mined.add(blocks.measure());
                assertEquals(AbilityOutcome.APPLIED, area.join().outcome());
                assertEquals(80, area.join().changed());
                assertEquals(Map.of("minecraft:gravel", 80), newDrops(blocks));
                assertTrue(jobTicks.stream().allMatch(tick -> tick.mutations() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK));
                System.out.println("MAX-LOAD area mining job ticks (mutations/µs): " + jobTicks.stream()
                    .filter(tick -> tick.mutations() > 0).map(tick -> tick.mutations() + "/" + tick.elapsedNanos() / 1_000).toList());
                report("area mining over instances, breaks and their completions", mined);

                // Together: everything due in one tick (see together()).
                int stringsBefore = strings() - 40;
                Together together = together(blocks, mining, breaker, cells(STRINGS, 104).subList(64, 104));
                int pendingBefore = blocks.blocks.health().pending();
                int stringsAtStart = strings();
                int jobReports = jobTicks.size();
                Tick all = blocks.measure();
                ContentBlockBudget.TickReport shared = current(blocks);
                int supportRemoved = stringsAtStart - strings();
                int jobMutations = jobTicks.subList(jobReports, jobTicks.size()).stream().mapToInt(BlockOperationJobs.TickReport::mutations).sum();
                System.out.printf("MAX-LOAD combined tick: %d µs server thread (%d pending before it). Content's budget: %d units, %d"
                        + " changes, %d µs measured, per lane %s; %d support removals. World's job: %d changes. The tick before: %d µs of"
                        + " scheduled work plus %d µs raised inside events (publication, 40 support breaks, the explosion, 64 state"
                        + " admissions)%n",
                    all.nanos() / 1_000, pendingBefore, shared.units(), shared.changes(), shared.elapsedNanos() / 1_000, lanes(shared),
                    supportRemoved, jobMutations, together.before() / 1_000, together.raised() / 1_000);
                assertTrue(shared.changes() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK, shared.toString());
                // World's job keeps its own 2 ms target: each break is a real BlockBreakEvent Content accepts, so it may stop short.
                assertTrue(jobMutations > 0 && jobMutations <= WorldBlockOperationsContract.MUTATIONS_PER_TICK, "job changes " + jobMutations);

                List<Tick> after = completeTogether(blocks, together);
                report("the ticks after the combined one, until everything completed", after);
                assertEquals(AbilityOutcome.APPLIED, together.job().join().outcome());
                for (EffectOperation<Changed> change : together.changes()) assertOutcome(AbilityOutcome.APPLIED, change);
                assertEquals(stringsBefore, strings());
                assertEquals(Map.of("minecraft:gravel", 64 + 80, "minecraft:feather", 80), newDrops(blocks), "once each");
                ContentBlockRuntime.Health health = blocks.blocks.health();
                assertEquals(0, health.pending());
                assertEquals(0, health.conflicted());
                assertEquals(0, health.retired(), "the glowing Item is back: its instances resumed");
                assertCeiling(blocks);
            } finally {
                mining.close();
                HandlerList.unregisterAll(mining);
            }
        }
    }

    // ---- The shared budget's enforcement, deterministic.

    @Test
    void theSharedBudgetBoundsTheCombinedTickAndEverySystemGetsItsTurnOnAScriptedClock() throws Exception {
        long step = 100_000L;
        try (Harness blocks = full(COUNT_ONLY)) {
            retireGlows(blocks);
            // From here every unit of the shared budget measures 0.1 ms: a tick holds 20 units, then its 2 ms are spent.
            blocks.blocks.budget().useClock(stepping(step));
            List<BlockOperationJobs.TickReport> jobTicks = new ArrayList<>();
            WorldBlockOperationsRuntime mining = new WorldBlockOperationsRuntime(blocks.main, server::getPlayer, server::getWorld,
                server::isPrimaryThread, System::nanoTime, (cell, tool) -> true, jobTicks::add);
            server.getPluginManager().registerEvents(mining, plugin);
            try {
                Digger breaker = digger(new ItemStack(Material.STICK));
                Together together = together(blocks, mining, breaker, cells(STRINGS, 40));
                blocks.measure();
                ContentBlockBudget.TickReport combined = current(blocks);
                assertEquals(20, combined.units(), "the time target: 20 units of 0.1 ms, " + combined);
                assertTrue(combined.elapsedNanos() <= ContentBlockBudget.TICK_BUDGET_NANOS, combined.toString());
                assertTrue(combined.changes() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK, combined.toString());
                // Round-robin: every system with work ready had its turns in the same tick, none took the tick alone.
                for (ContentBlockBudget.Kind kind : List.of(ContentBlockBudget.Kind.BREAKS, ContentBlockBudget.Kind.FORCES,
                    ContentBlockBudget.Kind.SUPPORT, ContentBlockBudget.Kind.RECONCILIATION))
                    assertTrue(combined.lane(kind).units() >= 2, kind + " in " + combined);

                long last = combined.window();
                List<ContentBlockBudget.TickReport> after = new ArrayList<>();
                for (int tick = 0; tick < 100 && !together(blocks, together); tick++) {
                    blocks.measure();
                    ContentBlockBudget.TickReport report = current(blocks);
                    if (report.window() > last) after.add(report);
                }
                assertTrue(together(blocks, together), "everything completed");
                for (ContentBlockBudget.TickReport report : after) {
                    assertTrue(report.units() <= 20 && report.elapsedNanos() <= ContentBlockBudget.TICK_BUDGET_NANOS
                        && report.changes() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK, report.toString());
                }
                blocks.settle();
                assertEquals(AbilityOutcome.APPLIED, together.job().join().outcome());
                assertEquals(80, together.job().join().changed());
                for (EffectOperation<Changed> change : together.changes()) assertOutcome(AbilityOutcome.APPLIED, change);
                assertEquals(Map.of("minecraft:gravel", 64 + 80, "minecraft:feather", 80), newDrops(blocks), "once each");
                ContentBlockRuntime.Health health = blocks.blocks.health();
                assertEquals(new ContentBlockRuntime.Health("ready", CELLS - 64 - 80 - 40, 0, 0, 0, 0, 0), health);
                System.out.printf("MAX-LOAD shared budget on a scripted clock (0.1 ms a unit): the combined tick ran %s; everything"
                    + " completed %d ticks later%n", lanes(combined), after.size());
            } finally {
                mining.close();
                HandlerList.unregisterAll(mining);
            }
        }
    }

    @Test
    void deferredWorkStaysInFlightSoNothingIsOrphanedDroppedTwiceResampledOrActedOnMidOperation() throws Exception {
        try (Harness blocks = full(COUNT_ONLY)) {
            AtomicInteger samples = new AtomicInteger();
            ContentBlockBreaks.DropSampling dice = ContentBlockBreaks.DropSampling.random();
            blocks.blocks.breaks().useSampling(new ContentBlockBreaks.DropSampling() {
                @Override public double chance() {
                    samples.incrementAndGet();
                    return dice.chance();
                }

                @Override public int amount(int min, int max) { return dice.amount(min, max); }
            });
            // From here every unit of the shared budget measures 5 ms: one unit a tick, so every system's work waits its turn.
            blocks.blocks.budget().useClock(stepping(5_000_000L));
            UUID requester = player(null).getUniqueId();
            List<Block> blasted = cells(4, 8);
            List<Block> broken = cells(5, 4);
            List<Block> supports = cells(STRINGS, 4);
            List<Block> lanterns = cells(LANTERNS, 4);
            Digger digger = digger(new ItemStack(Material.STICK));
            call(new EntityExplodeEvent(player(null), blasted.get(0).getLocation(), new ArrayList<>(blasted), 4, ExplosionResult.DESTROY));
            broken.forEach(cell -> assertTrue(digger.breakBlock(cell)));
            // Paper refused this break after its event: its cell holds the block again before its completion's turn comes.
            Block refused = broken.get(3);
            refused.setType(Material.STONE);
            supports.forEach(digger::breakBlock);
            List<EffectOperation<Changed>> changes = new ArrayList<>();
            for (Block lantern : lanterns) changes.add(blocks.blocks.states().change(Request.set(requester, position(lantern), LANTERN, 0, "on")));
            assertEquals(8 + 4, samples.get(), "sampled once, when accepted");

            List<Block> removing = new ArrayList<>(blasted);
            removing.addAll(broken.subList(0, 3));
            List<ContentBlockBudget.Kind> served = new ArrayList<>();
            long last = current(blocks).window();
            for (int tick = 0; tick < 100 && (blocks.blocks.health().pending() > 0 || blocks.blocks.support().queued() > 0); tick++) {
                // Mid-operation, nothing acts on a cell whose removal or change is still to complete.
                for (Block cell : removing) {
                    if (!status(blocks, cell, ContentBlockInstance.Status.REMOVING)) continue;
                    assertTrue(call(new BlockPlaceEvent(cell, cell.getState(), cell.getRelative(BlockFace.DOWN), new ItemStack(Material.DIRT),
                        digger, true, EquipmentSlot.HAND)).isCancelled(), "a placement into " + cell);
                    assertTrue(call(new BlockFromToEvent(cell.getRelative(BlockFace.NORTH), cell)).isCancelled(), "water into " + cell);
                    assertTrue(call(new EntityExplodeEvent(player(null), cell.getLocation(), new ArrayList<>(List.of(cell)), 4,
                        ExplosionResult.DESTROY)).blockList().isEmpty(), "another explosion over " + cell);
                }
                if (status(blocks, refused, ContentBlockInstance.Status.REMOVING))
                    assertFalse(digger.breakBlock(refused), "a break of a cell whose break is still to complete");
                for (int index = 0; index < lanterns.size(); index++) {
                    if (changes.get(index).getCompletion().toCompletableFuture().isDone()) continue;
                    assertOutcome(AbilityOutcome.NO_ELIGIBLE_TARGET, blocks.blocks.states().change(Request.set(requester,
                        position(lanterns.get(index)), LANTERN, 0, "on")));
                    assertFalse(digger.breakBlock(lanterns.get(index)), "a break of a lantern whose change is still to commit");
                }
                blocks.measure();
                ContentBlockBudget.TickReport report = current(blocks);
                if (report.window() > last && report.units() > 0) {
                    assertEquals(1, report.units(), "one unit of 5 ms a tick: " + report);
                    served.addAll(report.lanes().keySet());
                    last = report.window();
                }
            }
            blocks.settle();
            assertEquals(0, blocks.blocks.health().pending());

            // Exactly once: every accepted removal dropped once, the refused break nothing, each support loss once, nothing
            // sampled again however long it waited.
            assertEquals(Map.of("minecraft:gravel", 8 + 3, "minecraft:feather", 8), newDrops(blocks));
            assertEquals(8 + 4 + 4, samples.get(), "no deferral samples anything again");
            // No orphan record and no ownerless block.
            for (Block cell : removing) {
                assertEquals(Material.AIR, cell.getType());
                assertTrue(blocks.blocks.at(position(cell)).isEmpty(), cell.toString());
            }
            for (Block support : supports) {
                Block wire = support.getRelative(BlockFace.UP);
                assertEquals(Material.AIR, wire.getType());
                assertTrue(blocks.blocks.at(position(wire)).isEmpty());
            }
            // The deferred break still checked that its cell really changed: it did not, so the instance stands, breakable again.
            assertEquals(Material.STONE, refused.getType());
            assertEquals(ContentBlockInstance.Status.COMMITTED, blocks.blocks.at(position(refused)).orElseThrow().status());
            assertEquals(ContentBlockRuntime.BreakCheck.Kind.BREAKABLE, blocks.blocks.breakCheck(refused).kind());
            for (EffectOperation<Changed> change : changes) assertOutcome(AbilityOutcome.APPLIED, change);
            assertEquals(new ContentBlockRuntime.Health("ready", CELLS - 8 - 3 - 4, 0, 0, 0, 0, 0), blocks.blocks.health());

            // The lanes took turns: in the first 16 units every one of them was served at least three times, where a fixed
            // priority would have served the 8 forced removals before any support loss or state commit.
            List<ContentBlockBudget.Kind> first = served.subList(0, Math.min(16, served.size()));
            Map<ContentBlockBudget.Kind, Integer> turns = new EnumMap<>(ContentBlockBudget.Kind.class);
            for (ContentBlockBudget.Kind kind : first) turns.merge(kind, 1, Integer::sum);
            for (ContentBlockBudget.Kind kind : List.of(ContentBlockBudget.Kind.BREAKS, ContentBlockBudget.Kind.FORCES,
                ContentBlockBudget.Kind.SUPPORT, ContentBlockBudget.Kind.STATES))
                assertTrue(turns.getOrDefault(kind, 0) >= 3, kind + " in " + first);
            System.out.println("MAX-LOAD one unit a tick, lanes served in order: " + served);
        }
    }

    // ---- The world at the caps.

    /** The 4,096 cells written, the runtime started on them with the budget reading {@code clock}, and every instance reconciled. */
    private Harness full(LongSupplier clock) throws Exception {
        Path directory = root.resolve("journal");
        ContentPlan plan = plan(true);
        writeWorld(plan, directory);
        Harness blocks = new Harness(plan, directory);
        blocks.blocks.budget().useClock(clock);
        List<Tick> ticks = reconcileAll(blocks);
        assertEquals(CELLS, blocks.blocks.health().cached());
        assertEquals(CELLS, ticks.stream().mapToInt(Tick::reconciled).sum());
        return blocks;
    }

    private List<Tick> reconcileAll(Harness blocks) {
        List<Tick> ticks = new ArrayList<>();
        ticks.add(blocks.start());
        for (int tick = 0; tick < 400 && blocks.blocks.reconciliation().reconciling() > 0; tick++) ticks.add(blocks.measure());
        assertEquals(0, blocks.blocks.reconciliation().reconciling());
        return ticks;
    }

    /** A publication without the glowing Item: its instances retire and their light goes, until nothing of it is left to do. */
    private void retireGlows(Harness blocks) throws Exception {
        blocks.active.activate(plan(false));
        blocks.blocks.afterPublication();
        for (int tick = 0; tick < 200 && (lights(GLOWS) > 0 || blocks.blocks.reconciliation().reconciling() > 0); tick++) blocks.measure();
        blocks.settle();
        assertEquals(0, lights(GLOWS));
        assertEquals(256, blocks.blocks.reconciliation().retiredCount());
    }

    /** What the combined tick found due: World's job, the blasted cells, the state changes, and what the tick before cost. */
    private record Together(CompletableFuture<WorldBlockOperationsContract.Outcome> job, List<Block> blasted,
                            List<EffectOperation<Changed>> changes, long before, long raised) {}

    /**
     * Everything due in one tick: the job is admitted and breaks its first instances in the tick before (Content completes them
     * from its budget on a later tick); in that tick a publication brings the glowing Item back (its 256 retired instances compared
     * again), {@code supports} are broken, an explosion reaches 64 stones and 64 lanterns are asked to change state.
     */
    private Together together(Harness blocks, WorldBlockOperationsRuntime mining, Digger breaker, List<Block> supports) throws Exception {
        CompletableFuture<WorldBlockOperationsContract.Outcome> job = mine(mining, MINED.get(1));
        long before = blocks.measure().nanos();
        UUID requester = player(null).getUniqueId();
        List<Block> blasted = cells(7, 64);
        List<EffectOperation<Changed>> changes = new ArrayList<>();
        ContentPlan glowingAgain = plan(true);
        long raised = timed(() -> {
            blocks.active.activate(glowingAgain);
            blocks.blocks.afterPublication();
            supports.forEach(breaker::breakBlock);
            call(new EntityExplodeEvent(player(null), blasted.get(0).getLocation(), new ArrayList<>(blasted), 4, ExplosionResult.DESTROY));
            for (Block lantern : cells(LANTERNS, 64))
                changes.add(blocks.blocks.states().change(Request.set(requester, position(lantern), LANTERN, 0, "on")));
        });
        return new Together(job, blasted, changes, before, raised);
    }

    /** Whether everything the combined tick found due has completed. */
    private boolean together(Harness blocks, Together together) {
        return together.job().isDone() && done(together.changes()) == together.changes().size() && blocks.blocks.health().pending() == 0
            && blocks.blocks.reconciliation().reconciling() == 0 && blocks.blocks.physics().pending() == 0
            && blocks.blocks.support().queued() == 0;
    }

    private List<Tick> completeTogether(Harness blocks, Together together) {
        List<Tick> ticks = new ArrayList<>();
        for (int tick = 0; tick < 100 && !together(blocks, together); tick++) ticks.add(blocks.measure());
        assertTrue(together(blocks, together), "everything completed");
        blocks.settle();
        return ticks;
    }

    /** Every Item under its own key, each carrying the one block profile its config gives it; the glowing one only if asked. */
    private static ContentPlan plan(boolean glowing) throws Exception {
        Map<String, String> configs = new LinkedHashMap<>();
        configs.put(STONE_KEY, STONE);
        configs.put(LANTERN_KEY, ContentBlockStatesTest.LANTERN);
        configs.put(STRING_KEY, ContentBlockSupportShapesTest.STRING);
        if (glowing) configs.put(GLOW_KEY, ContentBlockStatesTest.GLOWING);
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

    /** 256 records a chunk over the 16 loaded chunks, and the world as they recorded it. */
    private void writeWorld(ContentPlan plan, Path directory) throws IOException {
        ContentBlockProfile string = plan.capability(STRING_KEY, ContentBlockProfile.class).orElseThrow();
        for (int index = 0; index < 16; index++) {
            List<JsonObject> records = new ArrayList<>();
            for (int local = 0; local < 256; local++) {
                Block cell = cell(index, local);
                cell.setType(Material.STONE);
                if (index == LANTERNS || index == LAST_LANTERN && local == 255) {
                    records.add(record(cell, LANTERN_KEY, STONE_DATA, "off", 0));
                } else if (index == GLOWS) {
                    Block light = cell.getRelative(BlockFace.UP);
                    light.setType(Material.LIGHT);
                    records.add(record(cell, GLOW_KEY, STONE_DATA, null, 12, light));
                } else if (index == STRINGS) {
                    Block wire = cell.getRelative(BlockFace.UP);
                    wire.setType(Material.TRIPWIRE);
                    records.add(record(wire, STRING_KEY, ContentBlockShapes.fingerprint(string, wire.getBlockData()), null, 0));
                } else if (MINED.contains(index) && cell.equals(origin(index))) {
                    // The block the miner broke natively; this chunk's 256th record stands two cells up in its corner.
                    cell.setType(Material.AIR);
                    Block corner = cell(index, 0).getRelative(BlockFace.UP, 2);
                    corner.setType(Material.STONE);
                    records.add(record(corner, STONE_KEY, STONE_DATA, null, 0));
                } else {
                    records.add(record(cell, STONE_KEY, STONE_DATA, null, 0));
                }
            }
            writeChunk(directory, index % 4, index / 4, records);
        }
    }

    /** The {@code local}th cell (row by row) of chunk {@code index} at the records' height. */
    private Block cell(int index, int local) {
        return world.getBlockAt((index % 4) * 16 + local % 16, Y, (index / 4) * 16 + local / 16);
    }

    private List<Block> cells(int index, int count) {
        List<Block> cells = new ArrayList<>();
        for (int local = 0; local < count; local++) cells.add(cell(index, local));
        return cells;
    }

    private Block origin(int index) { return cell(index, 8 + 8 * 16); }

    /** Content's light cells above and below chunk {@code index}'s records. */
    private int lights(int index) {
        int lit = 0;
        for (Block cell : cells(index, 256)) {
            if (cell.getRelative(BlockFace.UP).getType() == Material.LIGHT) lit++;
            if (cell.getRelative(BlockFace.DOWN).getType() == Material.LIGHT) lit++;
        }
        return lit;
    }

    private int strings() {
        int count = 0;
        for (Block support : cells(STRINGS, 256)) if (support.getRelative(BlockFace.UP).getType() == Material.TRIPWIRE) count++;
        return count;
    }

    /** A 9 × 9 area around chunk {@code index}'s centre, mined by a player standing above it and looking down. */
    private CompletableFuture<WorldBlockOperationsContract.Outcome> mine(WorldBlockOperationsRuntime mining, int index) {
        Block origin = origin(index);
        Digger miner = digger(new ItemStack(Material.DIAMOND_PICKAXE));
        miner.teleport(new Location(world, origin.getX() + .5, Y + 2, origin.getZ() + .5, 0, 90));
        return mining.breakArea(new WorldBlockOperationsContract.AreaBreak(miner.getUniqueId(), position(origin), 4, 1,
            WorldBlockOperationsContract.Mineable.ANY, MINING)).getCompletion().toCompletableFuture();
    }

    // ---- Measurement.

    private static long timed(Runnable work) {
        long start = System.nanoTime();
        work.run();
        return System.nanoTime() - start;
    }

    /** A scripted clock: every unit of the budget measures {@code step} (each read moves it on by that much). */
    private static LongSupplier stepping(long step) {
        AtomicLong now = new AtomicLong();
        return () -> now.addAndGet(step);
    }

    /** The shared budget's report of the tick just measured; an empty one if no unit ran in it. */
    private static ContentBlockBudget.TickReport current(Harness blocks) {
        int now = Bukkit.getCurrentTick();
        List<ContentBlockBudget.TickReport> reports = blocks.blocks.budget().reports();
        for (int index = reports.size() - 1; index >= 0; index--) if (reports.get(index).tick() == now) return reports.get(index);
        return new ContentBlockBudget.TickReport(-1, now, 0, 0, 0, Map.of());
    }

    /** Every tick the shared budget kept a report of made at most 32 changes. */
    private static void assertCeiling(Harness blocks) {
        for (ContentBlockBudget.TickReport report : blocks.blocks.budget().reports())
            assertTrue(report.changes() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK, report.toString());
    }

    private static String lanes(ContentBlockBudget.TickReport report) {
        Map<String, String> lanes = new LinkedHashMap<>();
        report.lanes().forEach((kind, usage) -> lanes.put(kind.name().toLowerCase(java.util.Locale.ROOT),
            usage.units() + " units/" + usage.changes() + " changes/" + usage.nanos() / 1_000 + " µs"));
        return lanes.toString();
    }

    private static int done(List<EffectOperation<Changed>> changes) {
        return (int) changes.stream().filter(change -> change.getCompletion().toCompletableFuture().isDone()).count();
    }

    private static boolean status(Harness blocks, Block cell, ContentBlockInstance.Status status) {
        return blocks.blocks.at(position(cell)).map(record -> record.status() == status).orElse(false);
    }

    private static long maxNanos(List<Tick> ticks) { return ticks.stream().mapToLong(Tick::nanos).max().orElse(0); }

    private static void report(String label, List<Tick> ticks) {
        List<Long> times = ticks.stream().map(Tick::nanos).sorted().toList();
        long max = times.get(times.size() - 1);
        long median = times.get(times.size() / 2);
        long p95 = times.get(Math.min(times.size() - 1, (int) Math.ceil(times.size() * 0.95) - 1));
        long over = times.stream().filter(nanos -> nanos > ContentBlockBudget.TICK_BUDGET_NANOS).count();
        System.out.printf("MAX-LOAD %s: %d ticks; server thread per tick median %d µs, p95 %d µs, max %d µs; %d over the 2 ms target;"
                + " reconciled per tick max %d, its own time max %d µs%n",
            label, ticks.size(), median / 1_000, p95 / 1_000, max / 1_000, over,
            ticks.stream().mapToInt(Tick::reconciled).max().orElse(0),
            ticks.stream().mapToLong(Tick::reconciliationNanos).max().orElse(0) / 1_000);
    }

    // ---- Harness.

    /** The runtime with its three listeners, its journal on a queue of disk work, and a server thread whose every task is timed. */
    private final class Harness implements AutoCloseable {
        final QueuedExecutor io = new QueuedExecutor();
        final TickedMain main = new TickedMain();
        final ContentItemFactory items = StatefulContentFixture.items();
        final ActiveContentRuntime active;
        final FileContentBlockJournal journal;
        final ContentBlockRuntime blocks;
        final List<Listener> listeners;

        Harness(ContentPlan plan, Path directory) {
            active = new ActiveContentRuntime(items, plan);
            journal = new FileContentBlockJournal(directory, io, LOGGER, () -> {});
            blocks = new ContentBlockRuntime(active, journal, main, LOGGER);
            listeners = List.of(new BukkitContentBlockListener(blocks), new BukkitContentBlockSupportListener(blocks),
                new BukkitContentBlockLightListener(blocks));
            listeners.forEach(listener -> server.getPluginManager().registerEvents(listener, plugin));
        }

        /** Lists the journal and reads every loaded chunk's records: the loading tick. */
        Tick start() {
            main.nanos = 0;
            blocks.start();
            settle();
            return tick(main.nanos);
        }

        /** Disk work and the server thread's handed-back work, until neither has any: setup between measured ticks. */
        void settle() {
            while (!io.tasks.isEmpty() || !main.tasks.isEmpty()) {
                io.runAll();
                main.runAll();
            }
        }

        /**
         * One server tick, as Paper's scheduler runs it: the work scheduled for it (Content's budget tick, World's job), then the
         * journal results handed back since the last tick; every server-thread task is timed. A task either of them schedules for
         * a later tick runs on the next one. What the tick queued for disk is written after it, off the server thread, and handed
         * back in the next.
         */
        Tick measure() {
            server.getScheduler().performOneTick();
            io.runAll();
            main.nanos = 0;
            main.advance();
            main.runAll();
            long nanos = main.nanos;
            io.runAll();
            return tick(nanos);
        }

        void tick() { measure(); }

        private Tick tick(long nanos) {
            int now = Bukkit.getCurrentTick();
            var reports = blocks.reconciliation().reports().stream().filter(report -> report.tick() == now).toList();
            return new Tick(nanos, reports.stream().mapToInt(ContentBlockReconciliation.TickReport::instances).sum(),
                reports.stream().mapToLong(ContentBlockReconciliation.TickReport::elapsedNanos).sum());
        }

        ItemStack stack(String key, int amount) { return items.create(active.snapshot().items().get(key), amount); }

        @Override public void close() {
            listeners.forEach(HandlerList::unregisterAll);
            blocks.close();
            settle();
            journal.retire();
            io.runAll();
        }
    }

    /** Disk work waits here until the test runs it. */
    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }

    /**
     * The server thread: work handed to it waits in {@code tasks}; later and repeating work waits for its tick and runs oldest
     * first, as the scheduler runs it. Every task's time is added to {@code nanos}.
     */
    private static final class TickedMain implements MainThread {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        private final List<Timer> timers = new ArrayList<>();
        private long tick;
        private long sequence;
        long nanos;

        private final class Timer implements Registration {
            final long order = sequence++;
            final long period;
            final Runnable task;
            long due;
            boolean cancelled;

            Timer(long due, long period, Runnable task) { this.due = due; this.period = period; this.task = task; }

            @Override public void close() { cancelled = true; }
        }

        @Override public void execute(Runnable task) { tasks.add(task); }

        @Override public Registration later(long delayTicks, Runnable task) { return add(new Timer(tick + Math.max(1, delayTicks), 0, task)); }

        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            return add(new Timer(tick + Math.max(1, delayTicks), Math.max(1, periodTicks), task));
        }

        private Timer add(Timer timer) {
            timers.add(timer);
            return timer;
        }

        void runAll() { while (!tasks.isEmpty()) timed(tasks.remove()); }

        void advance() {
            tick++;
            List<Timer> due = timers.stream().filter(timer -> !timer.cancelled && timer.due <= tick)
                .sorted(Comparator.comparingLong(timer -> timer.order)).toList();
            for (Timer timer : due) {
                if (timer.cancelled) continue;
                if (timer.period > 0) timer.due += timer.period;
                else timer.cancelled = true;
                timed(timer.task);
            }
            timers.removeIf(timer -> timer.cancelled);
        }

        private void timed(Runnable task) {
            long start = System.nanoTime();
            try {
                task.run();
            } finally {
                nanos += System.nanoTime() - start;
            }
        }
    }

    /** A player whose item damage raises {@code PlayerItemDamageEvent}, as Paper's does. */
    private static final class Digger extends PlayerMock {
        Digger(ServerMock server, String name) { super(server, name); }

        @Override public void damageItemStack(EquipmentSlot slot, int amount) {
            Bukkit.getPluginManager().callEvent(new PlayerItemDamageEvent(this, getInventory().getItem(slot), amount));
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

    private PlayerMock player(ItemStack held) {
        PlayerMock player = server.addPlayer();
        player.teleport(new Location(world, 0.5, Y + 30, 0.5, 180, 0));
        player.getInventory().setItemInMainHand(held);
        return player;
    }

    private Digger digger(ItemStack tool) {
        Digger digger = new Digger(server, "digger" + ++players);
        server.addPlayer(digger);
        digger.teleport(new Location(world, 0.5, Y + 30, 0.5));
        digger.getInventory().setItemInMainHand(tool);
        return digger;
    }

    private PlayerInteractEvent click(Player player, Block support) {
        return call(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), support,
            BlockFace.UP, EquipmentSlot.HAND, CENTRE_TOP));
    }

    private <E extends Event> E call(E event) {
        server.getPluginManager().callEvent(event);
        return event;
    }

    private static int amount(Player player) {
        ItemStack held = player.getInventory().getItemInMainHand();
        return held == null || held.getType().isAir() ? 0 : held.getAmount();
    }

    /** What dropped since the last call, summed by native material. */
    private Map<String, Integer> newDrops(Harness blocks) {
        Map<String, Integer> found = new TreeMap<>();
        for (Item item : world.getEntitiesByClass(Item.class)) {
            if (!counted.add(item.getUniqueId())) continue;
            ItemStack stack = item.getItemStack();
            String key = blocks.items.itemKey(stack);
            found.merge(key != null ? key : stack.getType().getKey().toString(), stack.getAmount(), Integer::sum);
        }
        return found;
    }

    private static void assertOutcome(AbilityOutcome expected, EffectOperation<Changed> operation) {
        Changed changed = operation.getCompletion().toCompletableFuture().getNow(null);
        assertNotNull(changed, "completed");
        assertEquals(expected, changed.outcome(), changed.detail());
    }

    private static BlockPosition position(Block block) { return ContentBlockRuntime.position(block); }

    // ---- The journal on disk.

    /** A schema 2 committed record of {@code key} at {@code block}, its own root. */
    private JsonObject record(Block block, String key, String fingerprint, String state, int level, Block... lightCells) {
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
        record.addProperty("status", "committed");
        if (state == null) record.add("state", JsonNull.INSTANCE);
        else record.addProperty("state", state);
        JsonObject light = new JsonObject();
        light.addProperty("level", level);
        JsonArray listed = new JsonArray();
        for (Block cell : lightCells) {
            JsonObject at = new JsonObject();
            at.addProperty("x", cell.getX());
            at.addProperty("y", cell.getY());
            at.addProperty("z", cell.getZ());
            listed.add(at);
        }
        light.add("cells", listed);
        record.add("light", light);
        return record;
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
