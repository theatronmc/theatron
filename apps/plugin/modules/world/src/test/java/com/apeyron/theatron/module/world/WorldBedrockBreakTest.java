package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBedrockBreakContract;
import com.apeyron.theatron.api.world.WorldBedrockBreakContract.BreakBedrock;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.AreaBreak;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Mineable;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.logging.Logger;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * World's one bedrock request (Sprint 133 Ticket 14) on MockBukkit. MockBukkit's player break raises the real
 * BlockBreakEvent and sets air without a hardness check, as Paper's player break does not refuse bedrock
 * either; the drops and durability Paper applies to a broken bedrock block are live-Paper obligations. A job
 * that never ends fails its test within the timeout.
 */
@org.junit.jupiter.api.Timeout(60)
final class WorldBedrockBreakTest {
    private static final String ABILITY = "theatron:bedrock-breaking";

    private ServerMock server;
    private World world;
    private WorldBlockOperationsRuntime runtime;
    private final List<BlockOperationJobs.TickReport> reports = new ArrayList<>();
    /** The causation frame of every uncancelled break, as a protection or drop plugin would see it. */
    private final List<Optional<AbilityCausation>> broken = new ArrayList<>();
    private final AtomicBoolean refuse = new AtomicBoolean();

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("deep");
        var plugin = MockBukkit.createMockPlugin();
        for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) world.loadChunk(x, z, true);
        MainThread main = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delay, Runnable task) {
                var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
            }
            @Override public Registration repeating(long delay, long period, Runnable task) {
                var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
            }
        };
        runtime = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread, () -> 0L,
            (block, tool) -> true, reports::add);
        server.getPluginManager().registerEvents(runtime, plugin);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.HIGH) public void protect(BlockBreakEvent event) {
                if (refuse.get()) event.setCancelled(true);
            }
            @EventHandler(priority = EventPriority.MONITOR) public void observe(BlockBreakEvent event) {
                if (!event.isCancelled()) broken.add(AbilityCausation.current());
            }
        }, plugin);
    }

    @AfterEach void tearDown() {
        runtime.close();
        MockBukkit.unmock();
    }

    /** A player standing next to (x, 10, z) holding a diamond pickaxe. */
    private PlayerMock miner(int x, int z) {
        var miner = server.addPlayer();
        miner.teleport(new Location(world, x + 0.5, 11, z + 1.5, 0, 45));
        miner.getInventory().setItemInMainHand(new ItemStack(Material.DIAMOND_PICKAXE));
        return miner;
    }

    private CompletableFuture<Outcome> dig(PlayerMock miner, int x, int y, int z, BooleanSupplier current) {
        return runtime.breakBedrock(new BreakBedrock(miner.getUniqueId(), new BlockPosition(world.getUID(), x, y, z), ABILITY), current)
            .toCompletableFuture();
    }

    private static Outcome ended(CompletableFuture<Outcome> job) {
        assertTrue(job.isDone(), "the job has not ended");
        return job.join();
    }

    @Test void bedrockBreaksAsThePlayerOnTheNextTickInsideItsOwnFrame() {
        var miner = miner(4, 4);
        world.getBlockAt(4, 10, 4).setType(Material.BEDROCK);
        var asked = new AtomicInteger();
        var done = dig(miner, 4, 10, 4, () -> { asked.incrementAndGet(); return true; });
        assertFalse(done.isDone(), "nothing breaks inside the call that admitted the job");
        assertEquals(Material.BEDROCK, world.getBlockAt(4, 10, 4).getType());
        assertTrue(runtime.ticking());
        server.getScheduler().performTicks(1);
        var outcome = ended(done);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 1, 0, outcome.detail()), outcome);
        assertEquals(Material.AIR, world.getBlockAt(4, 10, 4).getType());
        assertTrue(asked.get() >= 1, "the asker's liveness is asked before the break");
        // The break is generated: protection and every observer see the request's own chain.
        assertEquals(1, broken.size());
        var frame = broken.get(0).orElseThrow();
        assertEquals(1, frame.depth()); assertEquals(Optional.of(ABILITY), frame.ability());
        assertEquals(1, reports.stream().mapToInt(BlockOperationJobs.TickReport::mutations).sum());
        assertFalse(runtime.ticking(), "the module task went with the job");
    }

    @Test void everyOtherRequestAndEveryOtherUnbreakableBlockStaysRefused() {
        // Area mining around bedrock still skips every bedrock block as ineligible.
        var miner = server.addPlayer();
        miner.teleport(new Location(world, 8.5, 66, 8.5, 0, 90));
        miner.getInventory().setItemInMainHand(new ItemStack(Material.NETHERITE_PICKAXE));
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) world.getBlockAt(8 + dx, 64, 8 + dz).setType(Material.BEDROCK);
        world.getBlockAt(8, 64, 8).setType(Material.AIR);
        var area = runtime.breakArea(new AreaBreak(miner.getUniqueId(), new BlockPosition(world.getUID(), 8, 64, 8), 1, 1,
            Mineable.ANY, "theatron:farming.area-mining")).getCompletion().toCompletableFuture();
        server.getScheduler().performTicks(2);
        var mined = ended(area);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, mined.outcome());
        assertEquals(0, mined.changed()); assertEquals(8, mined.skipped());
        assertTrue(mined.detail().endsWith("8 ineligible)"), mined.detail());
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++)
            if (dx != 0 || dz != 0) assertEquals(Material.BEDROCK, world.getBlockAt(8 + dx, 64, 8 + dz).getType());

        // The bedrock request is for bedrock alone: no other unbreakable block is admitted.
        var digger = miner(4, 4);
        for (var material : List.of(Material.BARRIER, Material.END_PORTAL_FRAME, Material.REINFORCED_DEEPSLATE, Material.COMMAND_BLOCK)) {
            world.getBlockAt(4, 10, 4).setType(material);
            var refused = ended(dig(digger, 4, 10, 4, () -> true));
            assertEquals(Outcome.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The block is not loaded bedrock"), refused, material.name());
            assertEquals(material, world.getBlockAt(4, 10, 4).getType());
        }
        // Bedrock that becomes another unbreakable block before its turn is skipped as changed.
        world.getBlockAt(4, 10, 4).setType(Material.BEDROCK);
        var swapped = dig(digger, 4, 10, 4, () -> true);
        world.getBlockAt(4, 10, 4).setType(Material.BARRIER);
        server.getScheduler().performTicks(1);
        var outcome = ended(swapped);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, outcome.outcome());
        assertEquals(1, outcome.skipped()); assertTrue(outcome.detail().contains("1 changed"), outcome.detail());
        assertEquals(Material.BARRIER, world.getBlockAt(4, 10, 4).getType());
        assertTrue(broken.isEmpty());
    }

    @Test void protectionDecidesAsForAnyBreak() {
        refuse.set(true);
        var miner = miner(4, 4);
        world.getBlockAt(4, 10, 4).setType(Material.BEDROCK);
        var done = dig(miner, 4, 10, 4, () -> true);
        server.getScheduler().performTicks(1);
        var outcome = ended(done);
        assertEquals(new Outcome(AbilityOutcome.DENIED, 0, 1, outcome.detail()), outcome);
        assertEquals(Material.BEDROCK, world.getBlockAt(4, 10, 4).getType());
        assertTrue(broken.isEmpty());
    }

    @Test void theAskerSayingNoOrTheToolLeavingItsSlotStopsTheJobWithoutAChange() {
        var miner = miner(4, 4);
        world.getBlockAt(4, 10, 4).setType(Material.BEDROCK);
        var live = new AtomicBoolean(true);
        var done = dig(miner, 4, 10, 4, live::get);
        live.set(false);
        server.getScheduler().performTicks(1);
        assertEquals(AbilityOutcome.CANCELLED, ended(done).outcome());
        assertEquals(0, ended(done).changed());
        assertEquals(Material.BEDROCK, world.getBlockAt(4, 10, 4).getType());

        var moved = dig(miner, 4, 10, 4, () -> true);
        miner.getInventory().setHeldItemSlot(miner.getInventory().getHeldItemSlot() + 1);
        server.getScheduler().performTicks(1);
        assertEquals(AbilityOutcome.STALE, ended(moved).outcome());
        assertTrue(ended(moved).detail().startsWith("the tool is no longer held"), ended(moved).detail());

        var elsewhere = server.addSimpleWorld("elsewhere");
        miner.getInventory().setHeldItemSlot(0);
        miner.getInventory().setItemInMainHand(new ItemStack(Material.DIAMOND_PICKAXE));
        var travelled = dig(miner, 4, 10, 4, () -> true);
        miner.teleport(elsewhere.getSpawnLocation());
        server.getScheduler().performTicks(1);
        assertEquals(AbilityOutcome.CANCELLED, ended(travelled).outcome());

        var closing = dig(miner(6, 6), 4, 10, 4, () -> true);
        runtime.close();
        assertEquals(AbilityOutcome.CANCELLED, ended(closing).outcome());
        assertEquals(Material.BEDROCK, world.getBlockAt(4, 10, 4).getType());
        assertTrue(broken.isEmpty());
        assertTrue(runtime.breakBedrock(new BreakBedrock(miner.getUniqueId(), new BlockPosition(world.getUID(), 4, 10, 4), ABILITY),
            () -> true).toCompletableFuture().isCompletedExceptionally(), "a closed runtime admits nothing");
    }

    @Test void admissionRefusesWhatIsNotLoadedBedrockAndKeepsTheSharedBudget() {
        var miner = miner(4, 4);
        world.getBlockAt(4, 10, 4).setType(Material.STONE);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, ended(dig(miner, 4, 10, 4, () -> true)).outcome());
        // An unloaded chunk is refused and never loaded.
        assertFalse(world.isChunkLoaded(20, 20));
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, ended(dig(miner, 320, 10, 320, () -> true)).outcome());
        assertFalse(world.isChunkLoaded(20, 20));
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, ended(dig(miner, 4, world.getMaxHeight(), 4, () -> true)).outcome());
        assertFalse(runtime.ticking(), "refusals take no job");

        // One job per player, whatever its kind.
        world.getBlockAt(4, 10, 4).setType(Material.BEDROCK);
        world.getBlockAt(5, 10, 4).setType(Material.BEDROCK);
        var first = dig(miner, 4, 10, 4, () -> true);
        assertEquals(AbilityOutcome.INSUFFICIENT_RESOURCE, ended(dig(miner, 5, 10, 4, () -> true)).outcome());
        server.getScheduler().performTicks(1);
        assertEquals(AbilityOutcome.APPLIED, ended(first).outcome());
        assertEquals(Material.BEDROCK, world.getBlockAt(5, 10, 4).getType());

        // No tool, or a player in another world, is stale.
        miner.getInventory().setItemInMainHand(null);
        assertEquals(AbilityOutcome.STALE, ended(dig(miner, 5, 10, 4, () -> true)).outcome());
        var away = miner(5, 5);
        away.teleport(server.addSimpleWorld("away").getSpawnLocation());
        assertEquals(AbilityOutcome.STALE, ended(dig(away, 5, 10, 4, () -> true)).outcome());
        assertEquals(Material.BEDROCK, world.getBlockAt(5, 10, 4).getType());
    }

    @Test void theWorldModuleProvidesTheSameRuntimeAsItsModuleOnlyBedrockSeam(@TempDir Path directory) {
        var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
        when(context.dataFolder()).thenReturn(directory.toFile());
        when(context.logger()).thenReturn(Logger.getLogger("world-bedrock-test"));
        var module = new WorldModule(); module.onLoad(context); module.onEnable();
        var operations = org.mockito.ArgumentCaptor.forClass(WorldBlockOperationsContract.class);
        var bedrock = org.mockito.ArgumentCaptor.forClass(WorldBedrockBreakContract.class);
        verify(context.capabilities()).provide(eq(WorldBlockOperationsContract.CAPABILITY), operations.capture());
        verify(context.capabilities()).provide(eq(WorldBedrockBreakContract.CAPABILITY), bedrock.capture());
        // One budget and one lifecycle: the bedrock seam is the block-operation runtime itself.
        assertSame(operations.getValue(), bedrock.getValue());
        var player = miner(0, 0);
        module.onDisable();
        assertTrue(bedrock.getValue().breakBedrock(new BreakBedrock(player.getUniqueId(),
            new BlockPosition(world.getUID(), 0, 10, 0), ABILITY), () -> true).toCompletableFuture().isCompletedExceptionally());
    }
}
