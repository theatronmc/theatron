package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.AreaBreak;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Mineable;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;
import org.bukkit.World;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.Damageable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;

/**
 * World's protected, budgeted block operations on MockBukkit. MockBukkit's player break raises the
 * real BlockBreakEvent and sets air, but applies no drops and no durability and cannot evaluate native
 * tool rules: {@link #TOOLS} stands in for Paper's Block#isPreferredTool, and drops and durability are
 * live-Paper obligations. Handler time is a controllable clock unless a test measures the real one.
 * A job that never ends fails its test within the timeout rather than blocking the suite.
 */
@org.junit.jupiter.api.Timeout(60)
final class WorldBlockOperationsRuntimeTest {
    private static final String MINING = "theatron:farming.area-mining";
    private static final RuntimeResourceReference HAMMER = new RuntimeResourceReference("theatron:item", "theatron:hammer");
    /** Stands in for Block#isPreferredTool: stone-like blocks need a pickaxe, obsidian a diamond or netherite one. */
    private static final ProtectedBlockBreak.ToolRule TOOLS = (block, tool) -> switch (block.getType()) {
        case OBSIDIAN -> tool.getType() == Material.DIAMOND_PICKAXE || tool.getType() == Material.NETHERITE_PICKAXE;
        case STONE, COBBLESTONE, DIAMOND_ORE -> tool.getType().name().endsWith("_PICKAXE");
        default -> true;
    };

    private ServerMock server;
    private World world;
    private org.bukkit.plugin.Plugin plugin;
    private MainThread main;
    private WorldBlockOperationsRuntime runtime;
    private final List<WorldBlockOperationsRuntime> runtimes = new ArrayList<>();
    private final List<BlockOperationJobs.TickReport> reports = new ArrayList<>();
    private final AtomicLong nanos = new AtomicLong();
    private final List<Runnable> tasks = new ArrayList<>();
    private final AtomicInteger openTasks = new AtomicInteger();
    /** Uncancelled breaks per position: a drop-granting plugin would pay each of these once. */
    private final Map<List<Integer>, Integer> broken = new HashMap<>();
    private final List<Optional<AbilityCausation>> frames = new ArrayList<>();
    /** Handler time each break adds to the controllable clock. */
    private long costPerBreak;

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("mine");
        plugin = MockBukkit.createMockPlugin();
        // MockBukkit reports only explicitly loaded chunks as loaded; World never loads one itself.
        for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) world.loadChunk(x, z, true);
        main = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delay, Runnable task) {
                var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
            }
            @Override public Registration repeating(long delay, long period, Runnable task) {
                tasks.add(task); openTasks.incrementAndGet();
                var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period);
                return () -> { scheduled.cancel(); openTasks.decrementAndGet(); };
            }
        };
        runtime = runtime(nanos::get);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void observe(BlockBreakEvent event) {
                frames.add(AbilityCausation.current());
                nanos.addAndGet(costPerBreak);
                if (event.isCancelled()) return;
                var block = event.getBlock();
                broken.merge(List.of(block.getX(), block.getY(), block.getZ()), 1, Integer::sum);
            }
        }, plugin);
    }

    @AfterEach void tearDown() {
        runtimes.forEach(WorldBlockOperationsRuntime::close);
        MockBukkit.unmock();
    }

    private WorldBlockOperationsRuntime runtime(LongSupplier clock) {
        var created = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread, clock, TOOLS, reports::add);
        server.getPluginManager().registerEvents(created, plugin);
        runtimes.add(created);
        return created;
    }

    /** A player above (x, 64, z) looking straight down, holding {@code tool}. */
    private PlayerMock miner(int x, int z, Material tool) {
        var miner = server.addPlayer();
        miner.teleport(new Location(world, x + 0.5, 66, z + 0.5, 0, 90));
        miner.getInventory().setItemInMainHand(new ItemStack(tool));
        return miner;
    }

    /** Fills {@code layers} squares downward from y 64 and leaves the observed origin broken. */
    private void fill(int x, int z, int radius, int layers, Material material) {
        for (int layer = 0; layer < layers; layer++)
            for (int dx = -radius; dx <= radius; dx++) for (int dz = -radius; dz <= radius; dz++)
                world.getBlockAt(x + dx, 64 - layer, z + dz).setType(material);
        world.getBlockAt(x, 64, z).setType(Material.AIR);
    }

    private AreaBreak request(PlayerMock miner, int x, int z, int radius, int layers, Mineable mineable) {
        return new AreaBreak(miner.getUniqueId(), new BlockPosition(world.getUID(), x, 64, z), radius, layers, mineable, MINING);
    }

    private CompletableFuture<Outcome> mine(WorldBlockOperationsRuntime blocks, PlayerMock miner, int x, int z, int radius, int layers, Mineable mineable) {
        return blocks.breakArea(request(miner, x, z, radius, layers, mineable)).getCompletion().toCompletableFuture();
    }

    private CompletableFuture<Outcome> mine(PlayerMock miner, int x, int z, int radius, int layers) {
        return mine(runtime, miner, x, z, radius, layers, Mineable.ANY);
    }

    private List<BlockOperationJobs.TickReport> working() {
        return reports.stream().filter(report -> report.inspected() > 0).toList();
    }

    @Test void aMaximalJobStaysUnderTheCeilingEveryTickRecordsHandlerTimeAndStopsTicking() {
        var measured = runtime(System::nanoTime);
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 4, 3, Material.STONE);
        var done = mine(measured, miner, 8, 8, 4, 3, Mineable.ANY);
        assertFalse(done.isDone());
        assertTrue(broken.isEmpty(), "nothing breaks inside the call that admitted the job");
        assertTrue(measured.ticking());
        server.getScheduler().performTicks(20);
        var outcome = done.join();
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 242, 0, outcome.detail()), outcome);
        var working = working();
        assertTrue(working.stream().allMatch(report -> report.mutations() <= 32), working.toString());
        assertEquals(242, working.stream().mapToInt(BlockOperationJobs.TickReport::mutations).sum());
        assertTrue(working.size() >= 8, "242 blocks need at least eight ticks at 32 per tick");
        assertEquals(242, broken.size()); assertTrue(broken.values().stream().allMatch(count -> count == 1));
        for (int layer = 0; layer < 3; layer++) for (int x = 4; x <= 12; x++) for (int z = 4; z <= 12; z++)
            assertEquals(Material.AIR, world.getBlockAt(x, 64 - layer, z).getType());
        // The module-owned task existed only while the job did.
        assertFalse(measured.ticking()); assertEquals(1, tasks.size()); assertEquals(0, openTasks.get());
        server.getScheduler().performTicks(20);
        assertEquals(working.size(), working().size(), "nothing runs while idle");
        var micros = working.stream().mapToLong(report -> report.elapsedNanos() / 1_000).sorted().toArray();
        System.out.printf("area-mining budget %s: %d ticks, mutations per tick %s, handler p95 %d us, max %d us%n",
            server.getMinecraftVersion(), working.size(),
            working.stream().map(BlockOperationJobs.TickReport::mutations).toList(),
            micros[(int) Math.ceil(micros.length * 0.95) - 1], micros[micros.length - 1]);
    }

    @Test void workYieldsAtTheTwoMillisecondTargetBeforeTheCeilingButAlwaysProgresses() {
        costPerBreak = 600_000; // Four breaks reach 2.4 ms; no fifth one starts.
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 1, 3, Material.STONE);
        var done = mine(miner, 8, 8, 1, 3);
        server.getScheduler().performTicks(20);
        assertEquals(26, done.join().changed());
        assertEquals(List.of(4, 4, 4, 4, 4, 4, 2), working().stream().map(BlockOperationJobs.TickReport::mutations).toList());
        assertTrue(working().stream().limit(6).allMatch(report -> report.elapsedNanos() >= BlockOperationJobs.TICK_BUDGET_NANOS));
        // A single break over the whole target still moves the job one block per tick.
        reports.clear();
        costPerBreak = 5_000_000;
        var slow = miner(24, 8, Material.DIAMOND_PICKAXE);
        fill(24, 8, 1, 1, Material.STONE);
        var slowDone = mine(slow, 24, 8, 1, 1);
        server.getScheduler().performTicks(20);
        assertEquals(8, slowDone.join().changed());
        assertEquals(List.of(1, 1, 1, 1, 1, 1, 1, 1), working().stream().map(BlockOperationJobs.TickReport::mutations).toList());
    }

    @Test void aJobThatCannotFinishInTimeEndsPartialBeforeTheHostDeadline() {
        costPerBreak = 5_000_000; // One block per tick: 242 blocks would need 242 ticks.
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 4, 3, Material.STONE);
        var done = mine(miner, 8, 8, 4, 3);
        server.getScheduler().performTicks(BlockOperationJobs.JOB_TICK_LIMIT);
        assertFalse(done.isDone());
        server.getScheduler().performTicks(1);
        var outcome = done.join();
        assertEquals(AbilityOutcome.PARTIAL, outcome.outcome());
        assertEquals(BlockOperationJobs.JOB_TICK_LIMIT, outcome.changed());
        assertTrue(outcome.detail().startsWith("the job ran out of time"), outcome.detail());
        server.getScheduler().performTicks(40);
        assertEquals(BlockOperationJobs.JOB_TICK_LIMIT, broken.size());
        assertFalse(runtime.ticking());
    }

    @Test void everyBlockIsCheckedAgainWhenItsTurnComes() {
        var miner = miner(8, 8, Material.IRON_PICKAXE);
        world.getBlockAt(7, 64, 7).setType(Material.STONE);       // breaks
        world.getBlockAt(7, 64, 8).setType(Material.BEDROCK);     // unbreakable whatever the tool
        world.getBlockAt(7, 64, 9).setType(Material.OBSIDIAN);    // an iron pickaxe cannot harvest it
        world.getBlockAt(8, 64, 7).setType(Material.STONE);       // a protection plugin refuses it
        world.getBlockAt(8, 64, 9).setType(Material.STONE);       // changes after capture
        world.getBlockAt(9, 64, 7).setType(Material.AIR);         // nothing to break: never selected
        world.getBlockAt(9, 64, 8).setType(Material.WATER);       // nothing to break: never selected
        world.getBlockAt(9, 64, 9).setType(Material.DIAMOND_ORE); // breaks
        var seen = new ArrayList<AbilityCausation>();
        var refuseAll = new AtomicBoolean();
        Listener protection = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void protect(BlockBreakEvent event) {
                AbilityCausation.current().ifPresent(seen::add);
                var block = event.getBlock();
                if (refuseAll.get() || block.getX() == 8 && block.getZ() == 7) event.setCancelled(true);
            }
        };
        server.getPluginManager().registerEvents(protection, plugin);
        var done = mine(miner, 8, 8, 1, 1);
        world.getBlockAt(8, 64, 9).setType(Material.DIRT);
        server.getScheduler().performTicks(3);
        var outcome = done.join();
        assertEquals(AbilityOutcome.APPLIED, outcome.outcome());
        assertEquals(2, outcome.changed()); assertEquals(4, outcome.skipped());
        assertTrue(outcome.detail().endsWith("(1 protected, 1 changed, 0 unloaded, 2 ineligible)"), outcome.detail());
        assertEquals(Map.of(List.of(7, 64, 7), 1, List.of(9, 64, 9), 1), broken);
        assertEquals(Material.STONE, world.getBlockAt(8, 64, 7).getType());
        assertEquals(Material.DIRT, world.getBlockAt(8, 64, 9).getType());
        assertEquals(Material.BEDROCK, world.getBlockAt(7, 64, 8).getType());
        assertEquals(Material.OBSIDIAN, world.getBlockAt(7, 64, 9).getType());
        // Protection decided on a generated break: a job admitted outside any frame starts its own chain at depth 1.
        assertEquals(3, seen.size());
        assertTrue(seen.stream().allMatch(frame -> frame.depth() == 1 && frame.ability().equals(Optional.of(MINING))
            && frame.generators().equals(List.of(MINING)) && frame.item().isEmpty()));
        assertEquals(1, seen.stream().map(AbilityCausation::chainId).distinct().count());
        // Protection refusing every block is a denial, with the counts.
        refuseAll.set(true);
        var guarded = miner(24, 8, Material.DIAMOND_PICKAXE);
        fill(24, 8, 1, 1, Material.STONE);
        var denied = mine(guarded, 24, 8, 1, 1);
        server.getScheduler().performTicks(3);
        assertEquals(new Outcome(AbilityOutcome.DENIED, 0, 8, denied.join().detail()), denied.join());
        HandlerList.unregisterAll(protection);
    }

    @Test void theMineableFilterSelectsByTheToolFamilysNativeTag() {
        // MockBukkit loads no mineable/* tags, which Paper always has; the test registers the two it uses.
        server.createMaterialTag(NamespacedKey.minecraft("mineable/pickaxe"), Tag.REGISTRY_BLOCKS, Material.STONE);
        server.createMaterialTag(NamespacedKey.minecraft("mineable/axe"), Tag.REGISTRY_BLOCKS, Material.OAK_LOG);
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 1, 1, Material.STONE);
        for (int z = 7; z <= 9; z++) world.getBlockAt(7, 64, z).setType(Material.OAK_LOG);
        var pickaxe = mine(runtime, miner, 8, 8, 1, 1, Mineable.PICKAXE);
        server.getScheduler().performTicks(3);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 5, 3, pickaxe.join().detail()), pickaxe.join(), "logs are not pickaxe blocks");
        assertEquals(Material.OAK_LOG, world.getBlockAt(7, 64, 8).getType());
        var axe = mine(runtime, miner, 8, 8, 1, 1, Mineable.AXE);
        server.getScheduler().performTicks(3);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 3, 0, axe.join().detail()), axe.join(), "only the logs are left, and they are axe blocks");
        // The hoe family is whatever the server's registry says. MockBukkit 1.21 has no such tag, so the job is
        // refused before any work; MockBukkit 26.2 resolves one without stone, so the job runs and selects nothing.
        fill(8, 8, 1, 1, Material.STONE);
        boolean hoeTag = org.bukkit.Bukkit.getTag(Tag.REGISTRY_BLOCKS, NamespacedKey.minecraft("mineable/hoe"), Material.class) != null;
        var hoe = mine(runtime, miner, 8, 8, 1, 1, Mineable.HOE);
        if (!hoeTag) {
            assertEquals(Outcome.refused(AbilityOutcome.FAILED, "The server has no mineable/hoe block tag"), ended(hoe));
            assertFalse(runtime.ticking(), "a refused family takes no job");
        } else {
            server.getScheduler().performTicks(3);
            assertEquals(new Outcome(AbilityOutcome.NO_ELIGIBLE_TARGET, 0, 8, ended(hoe).detail()), ended(hoe));
        }
        assertEquals(Material.STONE, world.getBlockAt(7, 64, 7).getType());
    }

    @Test void aJobAdmittedFromInsideAnotherJobsBreakStartsOnTheNextTick() {
        var first = miner(8, 8, Material.DIAMOND_PICKAXE);
        var second = miner(24, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 1, 1, Material.STONE);
        fill(24, 8, 1, 1, Material.STONE);
        var admittedAt = new AtomicLong(-1);
        var firstBreakAt = new AtomicLong(-1);
        var nested = new ArrayList<CompletableFuture<Outcome>>();
        Listener starter = new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void start(BlockBreakEvent event) {
                long now = server.getScheduler().getCurrentTick();
                if (event.getBlock().getX() >= 23 && firstBreakAt.get() < 0) firstBreakAt.set(now);
                if (nested.isEmpty() && event.getPlayer().equals(first)) {
                    // Another chain, admitted while the first job's break is being handled.
                    nested.add(AbilityCausation.within(AbilityCausation.root(HAMMER, Optional.of("other")), () -> mine(second, 24, 8, 1, 1)));
                    admittedAt.set(now);
                }
            }
        };
        server.getPluginManager().registerEvents(starter, plugin);
        var done = mine(first, 8, 8, 1, 1);
        server.getScheduler().performTicks(3);
        HandlerList.unregisterAll(starter);
        assertEquals(8, ended(done).changed());
        assertEquals(8, ended(nested.getFirst()).changed());
        assertTrue(firstBreakAt.get() > admittedAt.get(), "admitted at tick " + admittedAt + ", first break at tick " + firstBreakAt);
    }

    /** A job's outcome once it has ended; a job still running fails the test instead of blocking it. */
    private static Outcome ended(CompletableFuture<Outcome> job) {
        assertTrue(job.isDone(), "the job has not ended");
        return job.join();
    }

    @Test void unloadedChunksAreSkippedAndNeverLoaded() {
        // At capture: the east column is in chunk (1, 0), which is not loaded.
        var miner = miner(15, 8, Material.DIAMOND_PICKAXE);
        fill(15, 8, 1, 1, Material.STONE);
        world.unloadChunk(1, 0);
        assertFalse(world.isChunkLoaded(1, 0));
        var done = mine(miner, 15, 8, 1, 1);
        server.getScheduler().performTicks(3);
        var outcome = done.join();
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 5, 3, outcome.detail()), outcome);
        assertTrue(outcome.detail().contains("3 unloaded"), outcome.detail());
        assertFalse(world.isChunkLoaded(1, 0), "the job never loads a chunk");
        for (int z = 7; z <= 9; z++) assertEquals(Material.STONE, world.getBlockAt(16, 64, z).getType());
        // After capture: the chunk unloads before the job reaches it.
        var later = miner(15, 20, Material.DIAMOND_PICKAXE);
        fill(15, 20, 1, 1, Material.STONE);
        var second = mine(later, 15, 20, 1, 1);
        world.unloadChunk(1, 1);
        server.getScheduler().performTicks(3);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 5, 3, second.join().detail()), second.join());
        assertFalse(world.isChunkLoaded(1, 1));
        for (int z = 19; z <= 21; z++) assertEquals(Material.STONE, world.getBlockAt(16, 64, z).getType());
    }

    @Test void onePlayerOneJobThirtyTwoJobsAndTheQueuedBudgetRefuseExcessWithoutAnyChange() {
        fill(8, 8, 4, 3, Material.STONE);
        var first = miner(8, 8, Material.DIAMOND_PICKAXE);
        var jobs = new ArrayList<CompletableFuture<Outcome>>(List.of(mine(first, 8, 8, 1, 1)));
        var again = mine(first, 8, 8, 1, 1).join();
        assertEquals(Outcome.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The player already has a bulk block job"), again);
        for (int player = 1; player < 32; player++) jobs.add(mine(miner(8, 8, Material.DIAMOND_PICKAXE), 8, 8, 1, 1));
        assertTrue(jobs.stream().noneMatch(CompletableFuture::isDone));
        var late = miner(8, 8, Material.DIAMOND_PICKAXE);
        assertEquals(Outcome.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server already runs 32 bulk block jobs"), mine(late, 8, 8, 1, 1).join());
        assertTrue(broken.isEmpty(), "refusals change nothing");
        server.getScheduler().performTicks(20);
        // Oldest first: the first job broke the eight blocks, the others found them changed.
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 8, 0, jobs.getFirst().join().detail()), jobs.getFirst().join());
        assertTrue(jobs.stream().skip(1).allMatch(job -> job.join().outcome() == AbilityOutcome.NO_ELIGIBLE_TARGET && job.join().skipped() == 8));
        assertEquals(8, broken.size()); assertTrue(broken.values().stream().allMatch(count -> count == 1));
        // Capacity is free again once jobs end.
        var freed = mine(late, 8, 8, 2, 1);
        server.getScheduler().performTicks(3);
        assertEquals(AbilityOutcome.APPLIED, freed.join().outcome()); assertEquals(16, freed.join().changed());
        // Sixteen maximal jobs queue 3,872 blocks; a seventeenth would pass 4,096 and is refused.
        fill(8, 8, 4, 3, Material.STONE);
        var maximal = new ArrayList<CompletableFuture<Outcome>>();
        for (int player = 0; player < 16; player++) maximal.add(mine(runtime, miner(8, 8, Material.DIAMOND_PICKAXE), 8, 8, 4, 3, Mineable.ANY));
        assertEquals(Outcome.refused(AbilityOutcome.INSUFFICIENT_RESOURCE, "The server's bulk block budget is full"),
            mine(runtime, miner(8, 8, Material.DIAMOND_PICKAXE), 8, 8, 4, 3, Mineable.ANY).join());
        server.getScheduler().performTicks(60);
        assertEquals(242, maximal.getFirst().join().changed());
    }

    @Test void aToolThatBreaksStopsTheRestAsPartialAndWorldChargesNoDurabilityOfItsOwn() {
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 1, 1, Material.STONE);
        var uses = new AtomicInteger();
        // Paper empties the hand when a break uses up the tool; this listener plays that part after three breaks.
        Listener wear = new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void wear(BlockBreakEvent event) {
                if (!event.isCancelled() && event.getPlayer().equals(miner) && uses.incrementAndGet() == 3)
                    miner.getInventory().setItemInMainHand(null);
            }
        };
        server.getPluginManager().registerEvents(wear, plugin);
        var done = mine(miner, 8, 8, 1, 1);
        server.getScheduler().performTicks(3);
        var outcome = done.join();
        assertEquals(new Outcome(AbilityOutcome.PARTIAL, 3, 0, outcome.detail()), outcome);
        assertTrue(outcome.detail().startsWith("the tool broke"), outcome.detail());
        assertEquals(3, broken.size());
        HandlerList.unregisterAll(wear);
        // MockBukkit's break applies no durability, so a full job leaves the tool as it was: World charges none itself.
        var careful = miner(24, 8, Material.DIAMOND_PICKAXE);
        fill(24, 8, 1, 1, Material.STONE);
        var full = mine(careful, 24, 8, 1, 1);
        server.getScheduler().performTicks(3);
        assertEquals(8, full.join().changed());
        assertEquals(0, ((Damageable) careful.getInventory().getItemInMainHand().getItemMeta()).getDamage());
        // Switching slots stops the job: partial after a change, stale before any.
        costPerBreak = 5_000_000;
        var fickle = miner(8, 20, Material.DIAMOND_PICKAXE);
        fill(8, 20, 1, 1, Material.STONE);
        var switched = mine(fickle, 8, 20, 1, 1);
        server.getScheduler().performTicks(1);
        fickle.getInventory().setHeldItemSlot(1);
        server.getScheduler().performTicks(2);
        assertEquals(new Outcome(AbilityOutcome.PARTIAL, 1, 0, switched.join().detail()), switched.join());
        assertTrue(switched.join().detail().startsWith("the tool is no longer held"));
        fickle.getInventory().setHeldItemSlot(0);
        fill(8, 20, 1, 1, Material.STONE);
        var early = mine(fickle, 8, 20, 1, 1);
        fickle.getInventory().setHeldItemSlot(2);
        server.getScheduler().performTicks(2);
        assertEquals(new Outcome(AbilityOutcome.STALE, 0, 0, early.join().detail()), early.join());
    }

    @Test void logoutDeathWorldChangeRetirementAndProviderLossCancelWithoutAnotherChange() {
        costPerBreak = 5_000_000; // One block per tick, so each stop lands mid-job.
        var elsewhere = server.addSimpleWorld("elsewhere");
        for (String stop : List.of("logout", "death", "world", "retired", "closed")) {
            broken.clear();
            var blocks = runtime(nanos::get);
            var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
            fill(8, 8, 1, 1, Material.STONE);
            var retired = new AtomicBoolean();
            var done = EffectInvocation.INSTANCE.invoke(() -> {
                if (retired.get()) throw new IllegalStateException("Invocation retired");
                return kotlin.Unit.INSTANCE;
            }, () -> blocks.breakArea(request(miner, 8, 8, 1, 1, Mineable.ANY))).getCompletion().toCompletableFuture();
            server.getScheduler().performTicks(2);
            assertEquals(2, broken.size(), stop);
            switch (stop) {
                case "logout" -> miner.disconnect();
                case "death" -> miner.setHealth(0);
                case "world" -> miner.teleport(new Location(elsewhere, 0, 64, 0));
                case "retired" -> retired.set(true);
                default -> blocks.close();
            }
            server.getScheduler().performTicks(5);
            var outcome = done.join();
            assertEquals(new Outcome(AbilityOutcome.CANCELLED, 2, 0, outcome.detail()), outcome, stop);
            assertEquals(2, broken.size(), stop + ": nothing changed after the stop");
            assertFalse(blocks.ticking(), stop);
            if (stop.equals("closed")) {
                // A task retained past close changes nothing, and the closed provider refuses new work.
                tasks.getLast().run();
                assertEquals(2, broken.size());
                assertThrows(IllegalStateException.class, () -> blocks.breakArea(request(miner, 8, 8, 1, 1, Mineable.ANY)));
            }
        }
    }

    @Test void generatedBreaksCarryTheJobsFrameAndCannotRestartTheSameAbilityAnywhereDownTheirChain() {
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        var bystander = miner(24, 8, Material.DIAMOND_PICKAXE);
        fill(8, 8, 1, 1, Material.STONE);
        fill(24, 8, 1, 1, Material.STONE);
        var root = AbilityCausation.root(HAMMER, Optional.of("mine"));
        var nested = new ArrayList<Outcome>();
        Listener reentrant = new Listener() {
            @EventHandler(priority = EventPriority.HIGH) public void again(BlockBreakEvent event) {
                var current = AbilityCausation.current().filter(AbilityCausation::generated);
                if (current.isEmpty() || !nested.isEmpty()) return;
                // A listener of the generated break asks again, for the miner and for another player.
                nested.add(mine(miner, 8, 8, 1, 1).join());
                nested.add(mine(bystander, 24, 8, 1, 1).join());
                // A program admitted from that break keeps the lineage.
                var admitted = current.get().admitting(HAMMER, Optional.of("second"));
                nested.add(AbilityCausation.within(admitted, () -> mine(miner, 8, 8, 1, 1).join()));
            }
        };
        server.getPluginManager().registerEvents(reentrant, plugin);
        var done = AbilityCausation.within(root, () -> mine(miner, 8, 8, 1, 1));
        server.getScheduler().performTicks(3);
        HandlerList.unregisterAll(reentrant);
        assertEquals(AbilityOutcome.APPLIED, done.join().outcome()); assertEquals(8, done.join().changed());
        assertEquals(3, nested.size());
        for (var refused : nested)
            assertEquals(Outcome.refused(AbilityOutcome.DENIED, MINING + " cannot start from breaks it generated"), refused);
        var generated = root.generate(MINING).orElseThrow();
        assertEquals(8, frames.size());
        assertTrue(frames.stream().allMatch(frame -> frame.equals(Optional.of(generated))), frames.toString());
        // Work four levels down cannot generate a fifth.
        var deep = root;
        for (int level = 0; level < AbilityCausation.MAX_DEPTH; level++)
            deep = deep.generate("theatron:world.damage-entity").orElseThrow().admitting(HAMMER, Optional.of("mine"));
        var tooDeep = AbilityCausation.within(deep, () -> mine(bystander, 24, 8, 1, 1)).join();
        assertEquals(AbilityOutcome.DENIED, tooDeep.outcome());
        assertTrue(tooDeep.detail().startsWith("Recursion depth would exceed 4"), tooDeep.detail());
        // Per chain, not per server: another chain mines at once.
        var other = AbilityCausation.within(AbilityCausation.root(HAMMER, Optional.of("mine")), () -> mine(bystander, 24, 8, 1, 1));
        server.getScheduler().performTicks(3);
        assertEquals(AbilityOutcome.APPLIED, other.join().outcome()); assertEquals(8, other.join().changed());
    }

    @Test void simultaneousMinersOnOverlappingRegionsBreakEveryBlockOnce() {
        var first = miner(8, 8, Material.DIAMOND_PICKAXE);
        var second = miner(9, 8, Material.DIAMOND_PICKAXE);
        for (int x = 7; x <= 10; x++) for (int z = 7; z <= 9; z++) world.getBlockAt(x, 64, z).setType(Material.STONE);
        // Both players have just broken their own origin.
        world.getBlockAt(8, 64, 8).setType(Material.AIR);
        world.getBlockAt(9, 64, 8).setType(Material.AIR);
        var a = mine(first, 8, 8, 1, 1);
        var b = mine(second, 9, 8, 1, 1);
        server.getScheduler().performTicks(3);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 7, 0, a.join().detail()), a.join());
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 3, 4, b.join().detail()), b.join());
        assertTrue(b.join().detail().contains("4 changed"), "the second job found the shared blocks already broken");
        assertEquals(10, broken.size()); assertTrue(broken.values().stream().allMatch(count -> count == 1));
        for (int x = 7; x <= 10; x++) for (int z = 7; z <= 9; z++) assertEquals(Material.AIR, world.getBlockAt(x, 64, z).getType());
    }

    @Test void refusalsTakeNoJobAndInvalidRequestsNeverReachTheWorld() {
        var miner = miner(8, 8, Material.DIAMOND_PICKAXE);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, mine(miner, 8, 8, 1, 1).join().outcome(), "nothing but air around");
        assertFalse(runtime.ticking()); assertEquals(0, openTasks.get());
        fill(8, 8, 1, 1, Material.STONE);
        var gone = miner(8, 8, Material.DIAMOND_PICKAXE);
        var request = request(gone, 8, 8, 1, 1, Mineable.ANY);
        gone.disconnect();
        assertEquals(Outcome.refused(AbilityOutcome.STALE, "The player is unavailable"), runtime.breakArea(request).getCompletion().toCompletableFuture().join());
        var elsewhere = server.addSimpleWorld("elsewhere");
        assertEquals(Outcome.refused(AbilityOutcome.STALE, "The origin is not in the player's world"), runtime.breakArea(new AreaBreak(miner.getUniqueId(),
            new BlockPosition(elsewhere.getUID(), 8, 64, 8), 1, 1, Mineable.ANY, MINING)).getCompletion().toCompletableFuture().join());
        miner.getInventory().setItemInMainHand(null);
        assertEquals(Outcome.refused(AbilityOutcome.STALE, "No tool is held"), mine(miner, 8, 8, 1, 1).join());
        assertTrue(broken.isEmpty()); assertFalse(runtime.ticking());
        var offThread = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, () -> false, nanos::get, TOOLS, reports::add);
        assertThrows(IllegalStateException.class, () -> offThread.breakArea(request));
        var player = miner.getUniqueId(); var origin = new BlockPosition(world.getUID(), 8, 64, 8);
        // Radius 0..4, layers 1..16, and 1..256 selected blocks besides the origin.
        for (int[] shape : new int[][] {{5, 1}, {-1, 1}, {1, 0}, {1, 17}, {0, 1}, {4, 4}, {2, 11}})
            assertThrows(IllegalArgumentException.class, () -> new AreaBreak(player, origin, shape[0], shape[1], Mineable.ANY, MINING));
        assertEquals(15, new AreaBreak(player, origin, 0, 16, Mineable.ANY, MINING).selected());
        assertEquals(249, new AreaBreak(player, origin, 2, 10, Mineable.ANY, MINING).selected());
        assertEquals(242, new AreaBreak(player, origin, 4, 3, Mineable.ANY, MINING).selected());
        assertThrows(IllegalArgumentException.class, () -> new AreaBreak(player, origin, 1, 1, Mineable.ANY, "mining"));
        assertThrows(NullPointerException.class, () -> new AreaBreak(player, origin, 1, 1, null, MINING));
        for (var invalid : List.<Runnable>of(
            () -> new Outcome(AbilityOutcome.APPLIED, 0, 3, "none"), () -> new Outcome(AbilityOutcome.PARTIAL, 0, 0, "none"),
            () -> new Outcome(AbilityOutcome.NO_ELIGIBLE_TARGET, 1, 0, "one"), () -> new Outcome(AbilityOutcome.STALE, 1, 0, "one"),
            () -> new Outcome(AbilityOutcome.INSUFFICIENT_RESOURCE, 0, 1, "one"), () -> new Outcome(AbilityOutcome.CANCELLED, -1, 0, "negative"),
            () -> new Outcome(AbilityOutcome.CANCELLED, 200, 57, "too many"), () -> new Outcome(AbilityOutcome.FAILED, 0, 0, "x".repeat(257))))
            assertThrows(IllegalArgumentException.class, invalid::run);
        assertEquals(2, new Outcome(AbilityOutcome.CANCELLED, 2, 0, "the player left").changed(), "cancellation after a change keeps its count");
    }
}
