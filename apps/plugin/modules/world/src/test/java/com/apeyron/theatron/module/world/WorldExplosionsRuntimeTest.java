package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.ExplosiveProjectile;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import com.apeyron.theatron.api.world.WorldExplosionContract.Exploded;
import com.apeyron.theatron.api.world.WorldExplosionContract.Explosion;
import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.module.world.WorldEntityEffectsRuntimeTest.Observer;
import com.apeyron.theatron.module.world.WorldEntityEffectsRuntimeTest.PaperPlayer;
import com.apeyron.theatron.module.world.WorldEntityEffectsRuntimeTest.PaperZombie;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.entity.ArmorStand;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import static org.junit.jupiter.api.Assertions.*;

/**
 * World's explosions on MockBukkit. Impacts land at (0.5, 64, 8.5), above a dirt pit when a test digs
 * one; the player stands elsewhere. Damage goes through Paper-faithful entities, so every hit is a real
 * damage event, and the tracing world stands in for Paper's block ray trace. MockBukkit breaks a block by
 * setting air and drops nothing: drops are a live-Paper obligation.
 */
class WorldExplosionsRuntimeTest {
    private static final String ABILITY = "theatron:combat.projectile";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", "theatron:staff");

    private ServerMock server;
    private WorldEntityStrikesRuntimeTest.TracingWorld world;
    private org.bukkit.plugin.Plugin plugin;
    private PaperPlayer caster;
    private WorldBlockOperationsRuntime blocks;
    private WorldExplosionsRuntime explosions;
    private Observer observer;
    private final List<BlockBreakEvent> breaks = new ArrayList<>();
    private final List<Optional<AbilityCausation>> breakFrames = new ArrayList<>();
    private final List<BlockOperationJobs.TickReport> reports = new ArrayList<>();

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        world = new WorldEntityStrikesRuntimeTest.TracingWorld();
        server.addWorld(world);
        // MockBukkit reports only explicitly loaded chunks as loaded: blocks -32 to 47 on both axes.
        for (int x = -2; x <= 2; x++) for (int z = -2; z <= 2; z++) world.loadChunk(x, z);
        plugin = MockBukkit.createMockPlugin();
        var main = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delay, Runnable task) {
                var scheduled = server.getScheduler().runTaskLater(plugin, task, delay); return scheduled::cancel;
            }
            @Override public Registration repeating(long delay, long period, Runnable task) {
                var scheduled = server.getScheduler().runTaskTimer(plugin, task, delay, period); return scheduled::cancel;
            }
        };
        caster = new PaperPlayer(server, "Caster");
        server.addPlayer(caster);
        caster.teleport(new Location(world, 0.5, 64, 0.5));
        var effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
        server.getPluginManager().registerEvents(effects, plugin);
        blocks = new WorldBlockOperationsRuntime(main, server::getPlayer, server::getWorld, server::isPrimaryThread, System::nanoTime,
            (block, tool) -> true, reports::add);
        server.getPluginManager().registerEvents(blocks, plugin);
        explosions = new WorldExplosionsRuntime(server::getPlayer, server::getWorld, server::getEntity, effects, blocks, server::isPrimaryThread);
        observer = new Observer();
        server.getPluginManager().registerEvents(observer, plugin);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void observe(BlockBreakEvent event) {
                breaks.add(event); breakFrames.add(AbilityCausation.current());
            }
        }, plugin);
    }

    @AfterEach void tearDown() {
        blocks.close();
        MockBukkit.unmock();
    }

    @Test void theStruckEntityTakesTheImpactThenEachEligibleTargetVanillasBlastThroughConfirmedDamage() {
        var struck = zombie(0.5, 8.5, 100);
        var near = zombie(0.5, 10.5, 100);
        var walled = zombie(2.5, 8.5, 100);
        var far = zombie(0.5, 13, 100);
        var stand = world.spawn(new Location(world, 0.5, 64, 7.5), ArmorStand.class);
        // The player is inside the blast and is never its own target; a wall hides one zombie from the centre.
        caster.teleport(new Location(world, -1.5, 64, 8.5));
        for (int y = 63; y <= 67; y++) for (int z = 5; z <= 12; z++) world.getBlockAt(1, y, z).setType(Material.STONE);
        var exploded = explode(ExplosiveProjectile.FIREBALL, 2, false, Optional.of(struck.getUniqueId()));
        // 6 on impact; power 2 reaches 4 blocks: e = (1 − d / 4) × exposure and the damage is ((e² + e) / 2) × 28 + 1.
        assertEquals(100 - 6 - 29, struck.getHealth(), 1e-9);
        assertEquals(100 - 11.5, near.getHealth(), 1e-9);
        assertEquals(99, walled.getHealth(), 1e-9, "hidden behind the wall: vanilla's floor of 1");
        assertEquals(100, far.getHealth(), 1e-9, "beyond twice the power");
        assertEquals(AbilityOutcome.APPLIED, exploded.outcome());
        assertEquals(4, exploded.hits()); assertEquals(47.5, exploded.dealt(), 1e-9);
        var hit = observer.events.stream().map(event -> event.getEntity().getUniqueId()).toList();
        assertEquals(List.of(struck.getUniqueId(), struck.getUniqueId()), hit.subList(0, 2), "the impact, then the blast nearest first");
        assertEquals(Set.of(near.getUniqueId(), walled.getUniqueId()), Set.copyOf(hit.subList(2, 4)));
        assertFalse(hit.contains(stand.getUniqueId()) || hit.contains(caster.getUniqueId()));
        assertTrue(observer.events.stream().allMatch(event -> event.getDamager().getUniqueId().equals(caster.getUniqueId())),
            "every hit is credited to the player");
        var frames = observer.frames.stream().map(Optional::orElseThrow).toList();
        assertTrue(frames.stream().allMatch(frame -> frame.depth() == 1 && frame.ability().equals(Optional.of(ABILITY))), frames.toString());
        assertEquals(1, frames.stream().map(AbilityCausation::chainId).distinct().count(), "outside any frame the impact is its own chain");
        assertTrue(AbilityCausation.current().isEmpty(), "the frame closes with the impact");
        // Terrain was off: the wall stands, nothing broke and nothing is queued.
        assertEquals(Material.STONE, world.getBlockAt(1, 64, 8).getType());
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, terrain(exploded).outcome());
        server.getScheduler().performTicks(5);
        assertTrue(breaks.isEmpty());
    }

    @Test void insideTheLaunchFrameEachHitIsOneLevelDeeperAndBeyondTheCapNothingHappens() {
        var struck = zombie(0.5, 8.5, 100);
        var launch = AbilityCausation.root(ITEM, Optional.of("fire")).generate("theatron:combat.cone").orElseThrow();
        var exploded = AbilityCausation.within(launch, () -> explode(ExplosiveProjectile.WITHER_SKULL, 0, false, Optional.of(struck.getUniqueId())));
        assertEquals(AbilityOutcome.APPLIED, exploded.outcome()); assertEquals(1, exploded.hits());
        assertEquals(92, struck.getHealth(), 1e-9, "a skull's impact is 8, and power 0 explodes nothing");
        var frame = observer.frames.getFirst().orElseThrow();
        assertEquals(2, frame.depth()); assertEquals(launch.chainId(), frame.chainId());
        assertEquals(List.of("theatron:combat.cone", ABILITY), frame.generators());
        assertEquals(Optional.of(ITEM), frame.item()); assertEquals(Optional.of("fire"), frame.binding());
        // From depth 4 the impact would be depth 5: refused before any event, selection or break.
        pit(Material.DIRT);
        var deepest = launch.generate("theatron:test.two").flatMap(next -> next.generate("theatron:test.three"))
            .flatMap(next -> next.generate("theatron:test.four")).orElseThrow();
        var refused = AbilityCausation.within(deepest, () -> explode(ExplosiveProjectile.FIREBALL, 4, true, Optional.of(struck.getUniqueId())));
        assertEquals(AbilityOutcome.DENIED, refused.outcome());
        assertEquals(AbilityOutcome.DENIED, terrain(refused).outcome());
        server.getScheduler().performTicks(5);
        assertEquals(1, observer.events.size()); assertTrue(breaks.isEmpty());
        assertEquals(Material.DIRT, world.getBlockAt(0, 63, 8).getType());
    }

    @Test void protectedTerrainBreaksEachReachedBlockThroughItsOwnBreakEventOnTheSharedBudget() {
        pit(Material.DIRT);
        world.getBlockAt(0, 62, 8).setType(Material.OBSIDIAN);
        world.getBlockAt(1, 63, 8).setType(Material.BEDROCK);
        var fireball = explode(ExplosiveProjectile.FIREBALL, 2, true, Optional.empty());
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, fireball.outcome(), "nobody was in reach");
        assertTrue(breaks.isEmpty(), "the first block waits for the next tick");
        server.getScheduler().performTicks(20);
        var mined = terrain(fireball);
        assertEquals(AbilityOutcome.APPLIED, mined.outcome(), mined.detail());
        assertEquals(Material.AIR, world.getBlockAt(0, 63, 8).getType(), "the block under the impact");
        assertEquals(Material.OBSIDIAN, world.getBlockAt(0, 62, 8).getType(), "obsidian resists a fireball");
        assertEquals(Material.BEDROCK, world.getBlockAt(1, 63, 8).getType());
        assertEquals(mined.changed(), breaks.stream().filter(event -> !event.isCancelled()).count());
        assertTrue(breaks.stream().allMatch(event -> event.getPlayer().getUniqueId().equals(caster.getUniqueId())));
        assertTrue(breakFrames.stream().map(Optional::orElseThrow).allMatch(frame -> frame.depth() == 1
            && frame.ability().equals(Optional.of(ABILITY))), breakFrames.toString());
        // Nothing beyond the rays' reach: power 2 travels at most 2.7 blocks, less through dirt.
        for (int x = -3; x <= 3; x++) for (int y = 60; y <= 63; y++) for (int z = 5; z <= 11; z++) {
            double distance = Math.sqrt(Math.pow(x + 0.5 - 0.5, 2) + Math.pow(y + 0.5 - 64, 2) + Math.pow(z + 0.5 - 8.5, 2));
            if (distance > 2.7) assertNotEquals(Material.AIR, world.getBlockAt(x, y, z).getType(), x + "," + y + "," + z);
        }
        assertTrue(reports.stream().allMatch(report -> report.mutations() <= 32), "one ceiling for every job");

        // A charged skull breaks what the wither breaks; protection refuses one block through that block's own event.
        breaks.clear(); breakFrames.clear();
        pit(Material.DIRT);
        world.getBlockAt(0, 62, 8).setType(Material.OBSIDIAN);
        world.getBlockAt(1, 63, 8).setType(Material.BEDROCK);
        Listener protection = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void protect(BlockBreakEvent event) {
                var block = event.getBlock();
                if (block.getX() == 0 && block.getY() == 63 && block.getZ() == 8) event.setCancelled(true);
            }
        };
        server.getPluginManager().registerEvents(protection, plugin);
        var skull = explode(ExplosiveProjectile.CHARGED_WITHER_SKULL, 2, true, Optional.empty());
        server.getScheduler().performTicks(20);
        HandlerList.unregisterAll(protection);
        var outcome = terrain(skull);
        assertEquals(AbilityOutcome.APPLIED, outcome.outcome(), outcome.detail());
        assertTrue(outcome.detail().contains("1 protected"), outcome.detail());
        assertEquals(Material.DIRT, world.getBlockAt(0, 63, 8).getType(), "refused through its own break event");
        assertTrue(breaks.stream().anyMatch(event -> event.isCancelled() && event.getBlock().getY() == 63 && event.getBlock().getX() == 0));
        assertEquals(Material.AIR, world.getBlockAt(0, 62, 8).getType(), "a charged skull breaks obsidian");
        assertEquals(Material.BEDROCK, world.getBlockAt(1, 63, 8).getType(), "and never bedrock");
    }

    @Test void terrainEndsWithItsOwnerOrItsPlayerAndTakesThePlayersOneJob() {
        pit(Material.DIRT);
        var owner = new AtomicBoolean(true);
        var first = explode(ExplosiveProjectile.FIREBALL, 2, true, Optional.empty(), owner::get, 8.5);
        // The player's one bulk job is taken: a second impact still damages, but its terrain is refused.
        var struck = zombie(0.5, 8.5, 100);
        var second = explode(ExplosiveProjectile.FIREBALL, 2, true, Optional.of(struck.getUniqueId()));
        assertEquals(AbilityOutcome.APPLIED, second.outcome());
        assertEquals(AbilityOutcome.INSUFFICIENT_RESOURCE, terrain(second).outcome());
        // The projectile's owner is retired before the first block's turn: the job ends and nothing breaks.
        owner.set(false);
        server.getScheduler().performTicks(5);
        var cancelled = terrain(first);
        assertEquals(AbilityOutcome.CANCELLED, cancelled.outcome()); assertEquals(0, cancelled.changed());
        assertTrue(breaks.isEmpty());
        // A player who leaves takes the job with them.
        var leaving = explode(ExplosiveProjectile.FIREBALL, 2, true, Optional.empty());
        caster.disconnect();
        server.getScheduler().performTicks(5);
        assertEquals(AbilityOutcome.CANCELLED, terrain(leaving).outcome());
        assertTrue(breaks.isEmpty());
        assertEquals(Material.DIRT, world.getBlockAt(0, 63, 8).getType());
    }

    @Test void anImpactRefusesWhatItCannotCreditAndNeverReadsBeyondLoadedChunks() {
        var struck = zombie(0.5, 8.5, 100);
        var at = new WorldLocation(world.getUID(), 0.5, 64, 8.5, 0, 0);
        assertEquals(AbilityOutcome.STALE, explosions.explode(new Explosion(UUID.randomUUID(), at, Optional.of(struck.getUniqueId()),
            ExplosiveProjectile.FIREBALL, 1, true, ABILITY), () -> true).outcome());
        var elsewhere = server.addSimpleWorld("elsewhere");
        assertEquals(AbilityOutcome.STALE, explosions.explode(new Explosion(caster.getUniqueId(), new WorldLocation(elsewhere.getUID(),
            0.5, 64, 8.5, 0, 0), Optional.of(struck.getUniqueId()), ExplosiveProjectile.FIREBALL, 1, true, ABILITY), () -> true).outcome());
        var retired = explode(ExplosiveProjectile.FIREBALL, 1, true, Optional.of(struck.getUniqueId()), () -> false, 8.5);
        assertEquals(AbilityOutcome.CANCELLED, retired.outcome()); assertEquals(AbilityOutcome.CANCELLED, terrain(retired).outcome());
        assertTrue(observer.events.isEmpty()); assertEquals(100, struck.getHealth(), 1e-9);
        // Struck something no ability may hurt, with nothing to blast: nobody is eligible.
        var stand = world.spawn(new Location(world, 0.5, 64, 8.5), ArmorStand.class);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, explode(ExplosiveProjectile.FIREBALL, 0, false, Optional.of(stand.getUniqueId())).outcome());
        assertTrue(observer.events.isEmpty());
        // A protection provider cancels every hit: the impact says so, and no health was lost.
        Listener protection = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) { event.setCancelled(true); }
        };
        server.getPluginManager().registerEvents(protection, plugin);
        var cancelled = explode(ExplosiveProjectile.FIREBALL, 1, false, Optional.of(struck.getUniqueId()));
        HandlerList.unregisterAll(protection);
        assertEquals(AbilityOutcome.CANCELLED, cancelled.outcome()); assertEquals(100, struck.getHealth(), 1e-9);
        assertEquals(2, observer.events.size(), "both hits were raised and refused");
        // At the edge of the loaded area the rays stop at the unloaded chunk; nothing loads it.
        for (int x = 44; x <= 47; x++) for (int z = 7; z <= 9; z++) world.getBlockAt(x, 63, z).setType(Material.DIRT);
        var edge = explode(ExplosiveProjectile.FIREBALL, 2, true, Optional.empty(), () -> true, 47.5);
        server.getScheduler().performTicks(10);
        assertEquals(AbilityOutcome.APPLIED, terrain(edge).outcome());
        assertTrue(breaks.stream().allMatch(event -> event.getBlock().getX() <= 47));
        assertFalse(world.isChunkLoaded(3, 0));
        explosions.close();
        assertThrows(IllegalStateException.class, () -> explode(ExplosiveProjectile.FIREBALL, 1, false, Optional.empty()));
    }

    private PaperZombie zombie(double x, double z, double health) {
        var zombie = new PaperZombie(server);
        zombie.setLocation(new Location(world, x, 64, z));
        server.registerEntity(zombie);
        zombie.setMaxHealth(health);
        zombie.setHealth(health);
        return zombie;
    }

    /** A dirt pit under the impact, x −3 to 3, y 60 to 63, z 5 to 11. */
    private void pit(Material material) {
        for (int x = -3; x <= 3; x++) for (int y = 60; y <= 63; y++) for (int z = 5; z <= 11; z++)
            world.getBlockAt(x, y, z).setType(material);
    }

    private Exploded explode(ExplosiveProjectile kind, double power, boolean terrain, Optional<UUID> struck) {
        return explode(kind, power, terrain, struck, () -> true, 8.5);
    }

    /** An impact at (x, 64, 8.5) for the caster, or at (0.5, 64, 8.5) when x is 8.5. */
    private Exploded explode(ExplosiveProjectile kind, double power, boolean terrain, Optional<UUID> struck, BooleanSupplier owner, double x) {
        var at = x == 8.5 ? new WorldLocation(world.getUID(), 0.5, 64, 8.5, 0, 0) : new WorldLocation(world.getUID(), x, 64, 8.5, 0, 0);
        return explosions.explode(new Explosion(caster.getUniqueId(), at, struck, kind, power, terrain, ABILITY), owner);
    }

    /** The terrain job's outcome, once the test has ticked it to its end; never waited for. */
    private static Outcome terrain(Exploded exploded) {
        var outcome = exploded.terrain().toCompletableFuture().getNow(null);
        assertNotNull(outcome, "the terrain job has not ended");
        return outcome;
    }
}
