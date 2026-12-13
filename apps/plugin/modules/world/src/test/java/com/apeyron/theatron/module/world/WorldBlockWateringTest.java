package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Refill;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Refilled;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Source;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Water;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.Levelled;
import org.bukkit.block.data.type.Farmland;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.CauldronLevelChangeEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.util.RayTraceResult;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.world.WorldMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * Watering and refilling through World's block operations on MockBukkit. MockBukkit 26.2 models farmland
 * moisture and cauldron levels; 1.21.4 models neither, so the tests that need them are skipped there and a
 * refill from a water source runs on both. MockBukkit has no ray trace, so {@link SightWorld} samples one.
 */
@org.junit.jupiter.api.Timeout(60)
final class WorldBlockWateringTest {
    private static final String WATER = "theatron:farming.water";
    private static final String REFILL = "theatron:farming.refill";

    private ServerMock server;
    private SightWorld world;
    private WorldBlockOperationsRuntime runtime;
    private final AtomicBoolean refuseChanges = new AtomicBoolean();
    private final AtomicBoolean refuseCauldrons = new AtomicBoolean();
    private final List<Optional<AbilityCausation>> asked = new ArrayList<>();

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        world = new SightWorld();
        server.addWorld(world);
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
            (block, tool) -> true, report -> {});
        server.getPluginManager().registerEvents(runtime, plugin);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.HIGH) public void change(EntityChangeBlockEvent event) {
                asked.add(AbilityCausation.current());
                if (refuseChanges.get()) event.setCancelled(true);
            }
            @EventHandler(priority = EventPriority.HIGH) public void cauldron(CauldronLevelChangeEvent event) {
                asked.add(AbilityCausation.current());
                if (refuseCauldrons.get()) event.setCancelled(true);
            }
        }, plugin);
    }

    @AfterEach void tearDown() {
        runtime.close();
        MockBukkit.unmock();
    }

    private static void requireMoisture() {
        assumeTrue(Material.FARMLAND.createBlockData() instanceof Farmland, "MockBukkit 1.21.4 models no farmland moisture");
    }

    /** A player at (x, 64, z) facing +Z, holding a watering can. */
    private PlayerMock gardener(int x, int z) {
        var gardener = server.addPlayer();
        gardener.teleport(new Location(world, x + 0.5, 64, z + 0.5, 0, 0));
        gardener.getInventory().setItemInMainHand(new ItemStack(Material.SHEARS));
        return gardener;
    }

    private void farmland(int x, int y, int z, int moisture) {
        var block = world.getBlockAt(x, y, z);
        block.setType(Material.FARMLAND);
        var data = (Farmland) block.getBlockData();
        data.setMoisture(moisture);
        block.setBlockData(data);
    }

    private int moisture(int x, int y, int z) { return ((Farmland) world.getBlockAt(x, y, z).getBlockData()).getMoisture(); }

    private CompletableFuture<Outcome> water(PlayerMock gardener, int x, int y, int z, int radius, int moisture) {
        return runtime.water(new Water(gardener.getUniqueId(), new BlockPosition(world.getUID(), x, y, z), radius, moisture, WATER))
            .getCompletion().toCompletableFuture();
    }

    private Refilled refill(PlayerMock gardener) {
        return runtime.refill(new Refill(gardener.getUniqueId(), REFILL)).getCompletion().toCompletableFuture().join();
    }

    private static Outcome ended(CompletableFuture<Outcome> job) {
        assertTrue(job.isDone(), "the job has not ended");
        return job.join();
    }

    @Test void dryFarmlandOnTheClickedLayerAndBelowIsMoistenedAndNothingElseChanges() {
        requireMoisture();
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) farmland(8 + dx, 63, 8 + dz, 0);
        farmland(9, 63, 9, 7);
        farmland(8, 63, 10, 0);
        world.getBlockAt(7, 63, 7).setType(Material.DIRT);
        world.getBlockAt(8, 64, 8).setType(Material.WHEAT);
        var gardener = gardener(20, 20);
        // A click on the crop reaches the farmland under it.
        var job = water(gardener, 8, 64, 8, 1, 7);
        assertFalse(job.isDone(), "nothing changes inside the event that asked");
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 7, 0, outcome.detail()), outcome);
        assertTrue(outcome.detail().startsWith("finished: 7 moistened"), outcome.detail());
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++)
            if (!(dx == -1 && dz == -1)) assertEquals(7, moisture(8 + dx, 63, 8 + dz));
        assertEquals(0, moisture(8, 63, 10), "outside the radius");
        assertEquals(Material.WHEAT, world.getBlockAt(8, 64, 8).getType(), "nothing is made to grow");
        assertEquals(7, asked.size());
        assertTrue(asked.stream().allMatch(frame -> frame.isPresent() && frame.get().depth() == 1
            && frame.get().ability().equals(Optional.of(WATER))));
    }

    @Test void protectionRefusingEveryChangeIsADenialAndMoistensNothing() {
        requireMoisture();
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) farmland(8 + dx, 64, 8 + dz, 2);
        refuseChanges.set(true);
        var job = water(gardener(20, 20), 8, 64, 8, 1, 5);
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(new Outcome(AbilityOutcome.DENIED, 0, 9, outcome.detail()), outcome);
        assertEquals(2, moisture(8, 64, 8));
    }

    @Test void changedOrAlreadyMoistFarmlandAndUnloadedChunksAreSkippedWithoutLoadingAny() {
        requireMoisture();
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) farmland(15 + dx, 64, 8 + dz, 0);
        world.unloadChunk(1, 0);
        var job = water(gardener(-20, -20), 15, 64, 8, 1, 4);
        assertFalse(world.isChunkLoaded(1, 0), "capture never loads a chunk");
        world.getBlockAt(14, 64, 7).setType(Material.DIRT);
        farmland(14, 64, 9, 6);
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(new Outcome(AbilityOutcome.APPLIED, 4, 2, outcome.detail()), outcome);
        assertTrue(outcome.detail().contains("1 changed") && outcome.detail().contains("1 ineligible"), outcome.detail());
        assertFalse(world.isChunkLoaded(1, 0));
        assertEquals(Outcome.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No dry farmland around the origin"),
            ended(water(gardener(-30, -30), 14, 64, 8, 0, 4)), "farmland at the target already takes no job");
    }

    @Test void aWaterSourceWithinReachFillsWithoutChangingIt() {
        var gardener = gardener(8, 8);
        world.getBlockAt(8, 65, 11).setType(Material.WATER);
        assertEquals(new Refilled(AbilityOutcome.APPLIED, Optional.of(Source.WATER), "Filled from a water source"), refill(gardener));
        assertEquals(Material.WATER, world.getBlockAt(8, 65, 11).getType());
        assertEquals(FluidCollisionMode.SOURCE_ONLY, world.fluids, "only a source fills");
        world.getBlockAt(8, 65, 11).setType(Material.AIR);
        world.getBlockAt(8, 65, 14).setType(Material.WATER);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, refill(gardener).outcome(), "six blocks away is out of reach");
        world.getBlockAt(8, 65, 12).setType(Material.STONE);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, refill(gardener).outcome(), "a block that is no water stops the look");
        assertTrue(asked.isEmpty(), "a source asks nobody: it does not change");
    }

    @Test void aWaterCauldronLosesOneLevelPerRefillUnderProtection() {
        assumeTrue(Material.WATER_CAULDRON.createBlockData() instanceof Levelled, "MockBukkit 1.21.4 models no cauldron levels");
        var gardener = gardener(8, 8);
        var cauldron = world.getBlockAt(8, 65, 11);
        cauldron.setType(Material.WATER_CAULDRON);
        var full = (Levelled) cauldron.getBlockData();
        full.setLevel(2);
        cauldron.setBlockData(full);
        refuseCauldrons.set(true);
        assertEquals(Refilled.refused(AbilityOutcome.DENIED, "Protection kept the cauldron's water"), refill(gardener));
        assertEquals(2, ((Levelled) cauldron.getBlockData()).getLevel());
        refuseCauldrons.set(false);
        assertEquals(new Refilled(AbilityOutcome.APPLIED, Optional.of(Source.CAULDRON), "Filled from a water cauldron"), refill(gardener));
        assertEquals(1, ((Levelled) cauldron.getBlockData()).getLevel());
        assertEquals(AbilityOutcome.APPLIED, refill(gardener).outcome());
        assertEquals(Material.CAULDRON, cauldron.getType(), "the last level empties it");
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, refill(gardener).outcome(), "an empty cauldron fills nothing");
        assertTrue(asked.stream().allMatch(frame -> frame.isPresent() && frame.get().ability().equals(Optional.of(REFILL))));
    }

    @Test void anUnavailablePlayerAndTheRecursionCapFillNothing() {
        var gardener = gardener(8, 8);
        world.getBlockAt(8, 65, 11).setType(Material.WATER);
        var deepest = new AbilityCausation(UUID.randomUUID(), AbilityCausation.MAX_DEPTH, Optional.of("theatron:combat.bleed"),
            Optional.empty(), Optional.empty());
        assertEquals(AbilityOutcome.DENIED, AbilityCausation.within(deepest, () -> refill(gardener)).outcome());
        gardener.disconnect();
        assertEquals(Refilled.refused(AbilityOutcome.STALE, "The player is unavailable"), refill(gardener));
    }

    @Test void requestsAndResultsKeepTheirBounds() {
        var origin = new BlockPosition(UUID.randomUUID(), 0, 64, 0);
        UUID player = UUID.randomUUID();
        for (int[] bounds : new int[][] {{5, 7}, {-1, 7}, {1, 0}, {1, 8}})
            assertThrows(IllegalArgumentException.class, () -> new Water(player, origin, bounds[0], bounds[1], WATER));
        assertThrows(IllegalArgumentException.class, () -> new Water(player, origin, 1, 7, "water"));
        assertThrows(IllegalArgumentException.class, () -> new Refill(player, "refill"));
        assertThrows(IllegalArgumentException.class, () -> new Refilled(AbilityOutcome.APPLIED, Optional.empty(), "x"));
        assertThrows(IllegalArgumentException.class, () -> new Refilled(AbilityOutcome.DENIED, Optional.of(Source.WATER), "x"));
        assertThrows(IllegalArgumentException.class, () -> new Refilled(AbilityOutcome.PARTIAL, Optional.empty(), "x"));
    }

    /** Paper traces blocks and fluid sources natively; MockBukkit does not. Sampled, for whole blocks and sources. */
    static final class SightWorld extends WorldMock {
        FluidCollisionMode fluids;
        SightWorld() { super(Material.GRASS_BLOCK, 3); setName("garden"); }
        @Override public RayTraceResult rayTraceBlocks(Location start, Vector direction, double maxDistance,
                                                       FluidCollisionMode fluidCollisionMode, boolean ignorePassableBlocks) {
            fluids = fluidCollisionMode;
            Vector step = direction.clone().normalize().multiply(0.05);
            Vector position = start.toVector();
            for (double travelled = 0; travelled <= maxDistance; travelled += 0.05, position.add(step)) {
                var block = getBlockAt(position.getBlockX(), position.getBlockY(), position.getBlockZ());
                boolean source = block.getType() == Material.WATER
                    && (!(block.getBlockData() instanceof Levelled level) || level.getLevel() == 0);
                if (source && fluidCollisionMode != FluidCollisionMode.NEVER || block.getType().isSolid())
                    return new RayTraceResult(position.clone(), block, BlockFace.SELF);
            }
            return null;
        }
    }
}
