package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Crop;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Harvest;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Harvested;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.data.Ageable;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Harvest and replant through World's block operations on MockBukkit. The player's break raises the real
 * BlockBreakEvent and a replant the real BlockPlaceEvent; MockBukkit applies no drops, so where drops land
 * is a live-Paper obligation. MockBukkit 26.2 models crop ages and the runtime's own rule reads them;
 * MockBukkit 1.21.4 does not, so there the test marks ripe crops itself and a break clears the mark.
 * A job that never ends fails its test within the timeout.
 */
@org.junit.jupiter.api.Timeout(60)
final class WorldBlockHarvestTest {
    private static final String HARVEST = "theatron:farming.harvest";
    private static final Set<Crop> WHEAT = Set.of(Crop.WHEAT);

    private ServerMock server;
    private World world;
    private WorldBlockOperationsRuntime runtime;
    private final List<BlockOperationJobs.TickReport> reports = new ArrayList<>();
    private final AtomicBoolean refuseBreaking = new AtomicBoolean();
    private final AtomicBoolean refusePlacing = new AtomicBoolean();
    private final List<Optional<AbilityCausation>> placed = new ArrayList<>();
    /** Ripe crops, where the mock has no ages to read. */
    private final java.util.Set<List<Integer>> ripe = new java.util.HashSet<>();
    private boolean ageable;

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("farm");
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
        ageable = Material.WHEAT.createBlockData() instanceof Ageable;
        runtime = ageable
            ? new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread, () -> 0L,
                (block, tool) -> true, reports::add)
            : new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread, () -> 0L,
                (block, tool) -> true, reports::add, block -> ripe.contains(position(block.getX(), block.getY(), block.getZ())));
        server.getPluginManager().registerEvents(runtime, plugin);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.HIGH) public void breaking(BlockBreakEvent event) {
                if (refuseBreaking.get()) event.setCancelled(true);
            }
            @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true) public void broken(BlockBreakEvent event) {
                if (!event.isCancelled()) ripe.remove(position(event.getBlock().getX(), event.getBlock().getY(), event.getBlock().getZ()));
            }
            @EventHandler(priority = EventPriority.HIGH) public void placing(BlockPlaceEvent event) {
                placed.add(AbilityCausation.current());
                if (refusePlacing.get()) event.setCancelled(true);
            }
        }, plugin);
    }

    @AfterEach void tearDown() {
        runtime.close();
        MockBukkit.unmock();
    }

    /** A player above (x, 64, z) holding a hoe, with {@code seeds} in the inventory. */
    private PlayerMock farmer(int x, int z, ItemStack... seeds) {
        var farmer = server.addPlayer();
        farmer.teleport(new Location(world, x + 0.5, 66, z + 0.5, 0, 90));
        farmer.getInventory().setItemInMainHand(new ItemStack(Material.IRON_HOE));
        for (var stack : seeds) farmer.getInventory().addItem(stack);
        return farmer;
    }

    private void crop(int x, int y, int z, Material crop, Material soil, boolean mature) {
        world.getBlockAt(x, y - 1, z).setType(soil);
        var block = world.getBlockAt(x, y, z);
        block.setType(crop);
        if (!ageable) {
            if (mature) ripe.add(position(x, y, z)); else ripe.remove(position(x, y, z));
        } else if (mature) {
            var age = (Ageable) block.getBlockData();
            age.setAge(age.getMaximumAge());
            block.setBlockData(age);
        }
    }

    private static List<Integer> position(int x, int y, int z) { return List.of(x, y, z); }

    /** A mature square of {@code crop} at y 64 around (x, z). */
    private void field(int x, int z, int radius, Material crop, Material soil) {
        for (int dx = -radius; dx <= radius; dx++) for (int dz = -radius; dz <= radius; dz++) crop(x + dx, 64, z + dz, crop, soil, true);
    }

    private CompletableFuture<Harvested> harvest(PlayerMock farmer, int x, int z, int radius, int height, Set<Crop> crops, boolean replant) {
        return runtime.harvest(new Harvest(farmer.getUniqueId(), new BlockPosition(world.getUID(), x, 64, z), radius, height, crops,
            replant, HARVEST)).getCompletion().toCompletableFuture();
    }

    private static Harvested ended(CompletableFuture<Harvested> job) {
        assertTrue(job.isDone(), "the job has not ended");
        return job.join();
    }

    private static int count(PlayerMock player, Material material) {
        int total = 0;
        for (var stack : player.getInventory().getContents()) if (stack != null && stack.getType() == material) total += stack.getAmount();
        return total;
    }

    private boolean young(int x, int y, int z, Material crop) {
        var block = world.getBlockAt(x, y, z);
        if (block.getType() != crop) return false;
        return ageable ? ((Ageable) block.getBlockData()).getAge() == 0 : !ripe.contains(position(x, y, z));
    }

    @Test void matureCropsAreHarvestedAndEachReplantedWithOnePlainInventorySeed() {
        field(8, 8, 1, Material.WHEAT, Material.FARMLAND);
        var farmer = farmer(8, 8, new ItemStack(Material.WHEAT_SEEDS, 20));
        var job = harvest(farmer, 8, 8, 1, 0, WHEAT, true);
        assertFalse(job.isDone(), "nothing changes inside the event that asked");
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(new Harvested(AbilityOutcome.APPLIED, 9, 9, 0, outcome.detail()), outcome);
        for (int dx = -1; dx <= 1; dx++) for (int dz = -1; dz <= 1; dz++) assertTrue(young(8 + dx, 64, 8 + dz, Material.WHEAT));
        assertEquals(11, count(farmer, Material.WHEAT_SEEDS));
        // Every replant asked protection as a real placement, inside the harvest's generated frame.
        assertEquals(9, placed.size());
        assertTrue(placed.stream().allMatch(frame -> frame.isPresent() && frame.get().depth() == 1
            && frame.get().ability().equals(Optional.of(HARVEST))));
    }

    @Test void onlyMatureCropsOfTheChosenKindsInsideTheBoxAreTaken() {
        field(8, 8, 1, Material.WHEAT, Material.FARMLAND);
        crop(8, 64, 8, Material.WHEAT, Material.FARMLAND, false);
        crop(9, 64, 9, Material.CARROTS, Material.FARMLAND, true);
        crop(10, 64, 8, Material.WHEAT, Material.FARMLAND, true);
        crop(8, 66, 8, Material.WHEAT, Material.FARMLAND, true);
        var farmer = farmer(8, 8, new ItemStack(Material.WHEAT_SEEDS, 20));
        var job = harvest(farmer, 8, 8, 1, 1, WHEAT, false);
        server.getScheduler().performTicks(3);
        assertEquals(7, ended(job).harvested(), "the immature wheat and the carrots stay; the wheat outside the radius is not reached");
        assertTrue(young(8, 64, 8, Material.WHEAT));
        assertEquals(Material.CARROTS, world.getBlockAt(9, 64, 9).getType());
        assertEquals(Material.WHEAT, world.getBlockAt(10, 64, 8).getType());
        assertEquals(Material.WHEAT, world.getBlockAt(8, 66, 8).getType(), "two layers up is beyond a height of one");
        assertEquals(20, count(farmer, Material.WHEAT_SEEDS), "without replanting no seed is taken");
        assertEquals(Material.AIR, world.getBlockAt(7, 64, 7).getType());

        var carrots = harvest(farmer, 8, 8, 1, 0, Set.of(Crop.CARROTS, Crop.WHEAT), false);
        server.getScheduler().performTicks(3);
        assertEquals(1, ended(carrots).harvested());
        assertEquals(Harvested.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No mature crop of the chosen kinds around the origin"),
            ended(harvest(farmer, 8, 8, 1, 0, WHEAT, true)), "an empty use takes no job");
    }

    @Test void runningOutOfSeedsTheWrongSoilOrARefusedPlacementLeavesTheHarvestStanding() {
        field(8, 8, 1, Material.WHEAT, Material.FARMLAND);
        var farmer = farmer(8, 8, new ItemStack(Material.WHEAT_SEEDS, 4));
        var shortOfSeeds = harvest(farmer, 8, 8, 1, 0, WHEAT, true);
        server.getScheduler().performTicks(3);
        var outcome = ended(shortOfSeeds);
        assertEquals(new Harvested(AbilityOutcome.PARTIAL, 9, 4, 0, outcome.detail()), outcome);
        assertTrue(outcome.detail().contains("5 without a seed"), outcome.detail());
        assertEquals(0, count(farmer, Material.WHEAT_SEEDS));

        field(24, 8, 1, Material.WHEAT, Material.FARMLAND);
        var refused = farmer(24, 8, new ItemStack(Material.WHEAT_SEEDS, 20));
        refusePlacing.set(true);
        var denied = harvest(refused, 24, 8, 1, 0, WHEAT, true);
        server.getScheduler().performTicks(3);
        outcome = ended(denied);
        assertEquals(new Harvested(AbilityOutcome.PARTIAL, 9, 0, 0, outcome.detail()), outcome);
        assertTrue(outcome.detail().contains("9 refused placing"), outcome.detail());
        assertEquals(20, count(refused, Material.WHEAT_SEEDS), "a refused placement takes no seed");
        assertEquals(Material.AIR, world.getBlockAt(24, 64, 8).getType(), "and puts back what was there");
        refusePlacing.set(false);

        field(8, 24, 0, Material.WHEAT, Material.DIRT);
        var dirt = farmer(8, 24, new ItemStack(Material.WHEAT_SEEDS, 20));
        var offSoil = harvest(dirt, 8, 24, 0, 0, WHEAT, true);
        server.getScheduler().performTicks(3);
        assertEquals(1, ended(offSoil).harvested());
        assertEquals(0, ended(offSoil).replanted(), "wheat is only replanted on farmland");
        assertEquals(20, count(dirt, Material.WHEAT_SEEDS));
    }

    @Test void onlyPlainSeedsAreSpentAndAFullInventoryStillHarvests() {
        field(8, 8, 0, Material.WHEAT, Material.FARMLAND);
        // Marked the way Content marks its own Items: persistent data on the stack.
        var named = new ItemStack(Material.WHEAT_SEEDS, 5);
        var meta = named.getItemMeta();
        meta.getPersistentDataContainer().set(new org.bukkit.NamespacedKey("theatron", "item"),
            org.bukkit.persistence.PersistentDataType.STRING, "theatron:blessed_seeds");
        named.setItemMeta(meta);
        boolean distinguishable = !named.isSimilar(new ItemStack(Material.WHEAT_SEEDS));
        var farmer = farmer(8, 8, named);
        // Every other slot full: drops land as Paper drops them, and the one seed comes from the inventory.
        for (int slot = 0; slot < 36; slot++) if (farmer.getInventory().getItem(slot) == null) farmer.getInventory().setItem(slot, new ItemStack(Material.COBBLESTONE, 64));
        var job = harvest(farmer, 8, 8, 0, 0, WHEAT, true);
        server.getScheduler().performTicks(3);
        assertEquals(1, ended(job).harvested(), "a full inventory still harvests");
        // Where the mock cannot tell the marked stack from a plain one, the seed rule cannot be staged.
        if (distinguishable) {
            assertEquals(0, ended(job).replanted(), "a marked stack is never taken for a seed");
            assertEquals(5, count(farmer, Material.WHEAT_SEEDS));
        }
    }

    @Test void netherWartReplantsOnSoulSandWithItsOwnItem() {
        field(8, 8, 1, Material.NETHER_WART, Material.SOUL_SAND);
        var farmer = farmer(8, 8, new ItemStack(Material.NETHER_WART, 9));
        var job = harvest(farmer, 8, 8, 1, 0, Set.of(Crop.NETHER_WART), true);
        server.getScheduler().performTicks(3);
        assertEquals(AbilityOutcome.APPLIED, ended(job).outcome());
        assertEquals(9, ended(job).replanted());
        assertEquals(0, count(farmer, Material.NETHER_WART));
        assertTrue(young(8, 64, 8, Material.NETHER_WART));
    }

    @Test void protectionRefusingEveryBreakIsADenialThatTakesNoSeed() {
        field(8, 8, 1, Material.WHEAT, Material.FARMLAND);
        var farmer = farmer(8, 8, new ItemStack(Material.WHEAT_SEEDS, 20));
        refuseBreaking.set(true);
        var job = harvest(farmer, 8, 8, 1, 0, WHEAT, true);
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(new Harvested(AbilityOutcome.DENIED, 0, 0, 9, outcome.detail()), outcome);
        assertEquals(20, count(farmer, Material.WHEAT_SEEDS));
        assertTrue(placed.isEmpty());
    }

    @Test void changedCropsAndUnloadedChunksAreSkippedAndNothingIsLoaded() {
        field(15, 8, 1, Material.WHEAT, Material.FARMLAND);
        world.unloadChunk(1, 0);
        var farmer = farmer(15, 8, new ItemStack(Material.WHEAT_SEEDS, 20));
        var job = harvest(farmer, 15, 8, 1, 0, WHEAT, false);
        assertFalse(world.isChunkLoaded(1, 0), "capture never loads a chunk");
        // After capture: one crop is trampled and one grows back young before the job reaches them.
        world.getBlockAt(14, 64, 7).setType(Material.AIR);
        crop(14, 64, 9, Material.WHEAT, Material.FARMLAND, false);
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(new Harvested(AbilityOutcome.APPLIED, 4, 0, 2, outcome.detail()), outcome);
        assertTrue(outcome.detail().contains("1 changed") && outcome.detail().contains("1 ineligible"), outcome.detail());
        assertFalse(world.isChunkLoaded(1, 0));
    }

    @Test void aHarvestAndItsReplantCountAsTwoChangesAgainstTheTick() {
        field(0, 0, 4, Material.WHEAT, Material.FARMLAND);
        var farmer = farmer(0, 0, new ItemStack(Material.WHEAT_SEEDS, 64), new ItemStack(Material.WHEAT_SEEDS, 64));
        var job = harvest(farmer, 0, 0, 4, 0, WHEAT, true);
        server.getScheduler().performTicks(10);
        assertEquals(new Harvested(AbilityOutcome.APPLIED, 81, 81, 0, ended(job).detail()), ended(job));
        var working = reports.stream().filter(report -> report.inspected() > 0).toList();
        assertTrue(working.stream().allMatch(report -> report.mutations() <= 32 && report.inspected() <= 16), working.toString());
        assertEquals(162, working.stream().mapToInt(BlockOperationJobs.TickReport::mutations).sum());
        assertEquals(128 - 81, count(farmer, Material.WHEAT_SEEDS));
    }

    @Test void theFarmerLeavingCancelsTheRest() {
        field(8, 8, 4, Material.WHEAT, Material.FARMLAND);
        var farmer = farmer(8, 8, new ItemStack(Material.WHEAT_SEEDS, 64), new ItemStack(Material.WHEAT_SEEDS, 64));
        var job = harvest(farmer, 8, 8, 4, 0, WHEAT, true);
        server.getScheduler().performTicks(1);
        farmer.disconnect();
        server.getScheduler().performTicks(3);
        var outcome = ended(job);
        assertEquals(AbilityOutcome.CANCELLED, outcome.outcome());
        assertTrue(outcome.harvested() > 0 && outcome.harvested() < 81, outcome.toString());
    }

    @Test void requestsAndResultsKeepTheirBounds() {
        var origin = new BlockPosition(UUID.randomUUID(), 0, 64, 0);
        UUID player = UUID.randomUUID();
        for (int[] bounds : new int[][] {{5, 0}, {-1, 0}, {0, 5}, {0, -1}})
            assertThrows(IllegalArgumentException.class, () -> new Harvest(player, origin, bounds[0], bounds[1], WHEAT, true, HARVEST));
        assertThrows(IllegalArgumentException.class, () -> new Harvest(player, origin, 1, 1, Set.of(), true, HARVEST));
        assertThrows(IllegalArgumentException.class, () -> new Harvest(player, origin, 1, 1, WHEAT, true, "harvest"));
        assertThrows(IllegalArgumentException.class, () -> new Harvested(AbilityOutcome.APPLIED, 2, 3, 0, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Harvested(AbilityOutcome.APPLIED, 0, 0, 0, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Harvested(AbilityOutcome.NO_ELIGIBLE_TARGET, 1, 0, 0, "x"));
    }
}
