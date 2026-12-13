package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.EntityTargetShape;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Strike;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Struck;
import com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract;
import com.apeyron.theatron.api.world.WorldEntityTargetsContract.Selection;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.module.world.WorldEntityEffectsRuntimeTest.Observer;
import com.apeyron.theatron.module.world.WorldEntityEffectsRuntimeTest.PaperPlayer;
import com.apeyron.theatron.module.world.WorldEntityEffectsRuntimeTest.PaperZombie;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.UUID;
import java.util.concurrent.CompletionException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.bukkit.FluidCollisionMode;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Wolf;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.util.RayTraceResult;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.ZombieMock;
import org.mockbukkit.mockbukkit.world.WorldMock;
import static org.junit.jupiter.api.Assertions.*;

/** The caster stands at (0.5, 64, 0.5) looking along +Z; every target is placed relative to that axis. */
class WorldEntityStrikesRuntimeTest {
    private static final String CONE = "theatron:combat.filtered-cone";
    private static final String THRUST = "theatron:combat.thrust";
    private static final EntityTargetShape.Cone WIDE = new EntityTargetShape.Cone(16, 60);

    private ServerMock server;
    private TracingWorld world;
    private org.bukkit.plugin.Plugin plugin;
    private PaperPlayer caster;
    private WorldEntityEffectsRuntime effects;
    private WorldEntityStrikesRuntime strikes;
    private Observer observer;

    @BeforeEach void setUp() {
        server = MockBukkit.mock();
        world = new TracingWorld();
        server.addWorld(world);
        for (int x = -2; x <= 2; x++) for (int z = -2; z <= 2; z++) world.loadChunk(x, z);
        plugin = MockBukkit.createMockPlugin();
        caster = player("Caster", 0.5, 0.5);
        effects = new WorldEntityEffectsRuntime(server::getPlayer, server::getEntity, server::isPrimaryThread);
        server.getPluginManager().registerEvents(effects, plugin);
        strikes = new WorldEntityStrikesRuntime(server::getPlayer, effects, server::isPrimaryThread);
        observer = new Observer();
        server.getPluginManager().registerEvents(observer, plugin);
    }

    @AfterEach void tearDown() { MockBukkit.unmock(); }

    @Test void selfDashUsesYawPreservesVerticalVelocityAndStillMovesOnAMiss() {
        caster.setGameMode(GameMode.CREATIVE);
        caster.teleport(new Location(world, 0.5, 64, 0.5, 90, -90));
        caster.setVelocity(new Vector(0, -0.2, 0));
        var before = caster.getLocation();
        var result = dash(2);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, result.outcome());
        assertVelocity(new Vector(-2, -0.2, 0), caster.getVelocity());
        assertEquals(before, caster.getLocation(), "Dash applies physics, never teleports");
        assertTrue(observer.events.isEmpty());
    }

    @Test void zeroDashPreservesVelocityAndProtectedTargetsStillRefuseDamage() {
        caster.setVelocity(new Vector(0.1, 0.2, 0.3));
        dash(0);
        assertVelocity(new Vector(0.1, 0.2, 0.3), caster.getVelocity());
        var victim = zombie(0.5, 3);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler public void protect(EntityDamageByEntityEvent event) { event.setCancelled(true); }
        }, plugin);
        var result = dash(1);
        assertEquals(AbilityOutcome.CANCELLED, result.outcome());
        assertEquals(20, victim.getHealth());
        assertVelocity(new Vector(0, 0.2, 1), caster.getVelocity());
    }

    @Test void flyingAndRetiredCallsCannotMoveTheCaster() {
        caster.setAllowFlight(true); caster.setFlying(true);
        assertEquals(AbilityOutcome.DENIED, dash(1).outcome());
        assertVelocity(new Vector(), caster.getVelocity());
        caster.setFlying(false);
        assertThrows(IllegalStateException.class, () -> EffectInvocation.INSTANCE.invoke(() -> { throw new IllegalStateException("retired"); }, () -> dash(1)));
        assertVelocity(new Vector(), caster.getVelocity());
    }

    private Struck dash(double speed) {
        return strikes.strike(new com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.Request(
            new Strike(caster.getUniqueId(), new EntityTargetShape.Line(4, 0.5), 2, 2, THRUST), speed)).getCompletion().toCompletableFuture().join();
    }

    @Test void aMissedThrustStillPresentsItsReleaseWithoutDamage() {
        var viewer = org.mockito.Mockito.spy(caster);
        org.mockito.Mockito.doNothing().when(viewer).spawnParticle(org.mockito.ArgumentMatchers.eq(org.bukkit.Particle.END_ROD),
            org.mockito.ArgumentMatchers.any(Location.class), org.mockito.ArgumentMatchers.eq(1), org.mockito.ArgumentMatchers.eq(0d),
            org.mockito.ArgumentMatchers.eq(0d), org.mockito.ArgumentMatchers.eq(0d), org.mockito.ArgumentMatchers.eq(0d));
        org.mockito.Mockito.doNothing().when(viewer).playSound(org.mockito.ArgumentMatchers.any(Location.class),
            org.mockito.ArgumentMatchers.any(org.bukkit.Sound.class), org.mockito.ArgumentMatchers.anyFloat(), org.mockito.ArgumentMatchers.anyFloat());
        var runtime = new WorldEntityStrikesRuntime(id -> viewer, effects, server::isPrimaryThread);
        var result = runtime.strike(new Strike(caster.getUniqueId(), new EntityTargetShape.Line(4, 0.5), 2, 2, THRUST))
            .getCompletion().toCompletableFuture().join();
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, result.outcome());
        assertTrue(observer.events.isEmpty());
        org.mockito.Mockito.verify(viewer).playSound(org.mockito.ArgumentMatchers.any(Location.class),
            org.mockito.ArgumentMatchers.eq(org.bukkit.Sound.ENTITY_PLAYER_ATTACK_WEAK), org.mockito.ArgumentMatchers.eq(0.7f), org.mockito.ArgumentMatchers.eq(0.8f));
        runtime.close();
    }

    @Test void strikesEachTargetInTheConeOnceNearestFirstThroughConfirmedDamage() {
        var far = zombie(0.5, 9); var near = zombie(0.5, 3); var middle = zombie(0.5, 6);
        var nearestFirst = List.of(near.getUniqueId(), middle.getUniqueId(), far.getUniqueId());
        assertEquals(nearestFirst, select(WIDE, 16), "the read-only selection is the one the strike uses");
        assertEquals(new Struck(AbilityOutcome.APPLIED, 3, 3, OptionalDouble.of(6), "Damaged 3 of 3 selected targets"), strike(WIDE, 16, 2));
        for (var zombie : List.of(near, middle, far)) assertEquals(18, zombie.getHealth(), 1e-12);
        // One attributed Paper damage event per target, nearest first: no synthetic event before the real one.
        assertEquals(nearestFirst, observer.events.stream().map(event -> event.getEntity().getUniqueId()).toList());
        assertTrue(observer.events.stream().allMatch(event -> event.getDamager().getUniqueId().equals(caster.getUniqueId())));
        // Outside any frame the strike is its own chain: every hit is depth 1 of it, generated by the cone.
        var frames = observer.frames.stream().map(Optional::orElseThrow).toList();
        assertEquals(1, frames.stream().map(AbilityCausation::chainId).distinct().count());
        assertTrue(frames.stream().allMatch(frame -> frame.depth() == 1 && frame.ability().equals(Optional.of(CONE))), frames.toString());
        assertTrue(AbilityCausation.current().isEmpty(), "the frame closes with the strike");
        // Nothing is retained between uses: a second use strikes each target once more.
        assertEquals(3, strike(WIDE, 16, 2).applied());
        assertEquals(6, observer.events.size());
    }

    @Test void filteredConeLeavesDirectMeleeTargetToVanillaAndUsesCapForSecondaryTargets() {
        var direct = zombie(0.5, 2); var secondary = zombie(0.5, 4); var third = zombie(0.5, 6);
        var request = new WorldEntityFilteredStrikesContract.Request(
            new Strike(caster.getUniqueId(), WIDE, 1, 2, CONE), Optional.of(direct.getUniqueId()));
        var result = strikes.strike(request).getCompletion().toCompletableFuture().join();
        assertEquals(new Struck(AbilityOutcome.APPLIED, 1, 1, OptionalDouble.of(2), "Damaged 1 of 1 selected targets"), result);
        assertEquals(20, direct.getHealth(), 1e-12);
        assertEquals(18, secondary.getHealth(), 1e-12);
        assertEquals(20, third.getHealth(), 1e-12);
        assertEquals(List.of(secondary.getUniqueId()), observer.events.stream().map(event -> event.getEntity().getUniqueId()).toList());
    }

    @Test void coneShowsVanillaSweepFeedbackToCasterOnAirUse() {
        var viewer = org.mockito.Mockito.spy(caster);
        org.mockito.Mockito.doNothing().when(viewer).spawnParticle(org.mockito.ArgumentMatchers.eq(org.bukkit.Particle.SWEEP_ATTACK),
            org.mockito.ArgumentMatchers.any(Location.class), org.mockito.ArgumentMatchers.eq(1), org.mockito.ArgumentMatchers.eq(0d),
            org.mockito.ArgumentMatchers.eq(0d), org.mockito.ArgumentMatchers.eq(0d), org.mockito.ArgumentMatchers.eq(0d));
        org.mockito.Mockito.doNothing().when(viewer).playSound(org.mockito.ArgumentMatchers.any(Location.class),
            org.mockito.ArgumentMatchers.any(org.bukkit.Sound.class), org.mockito.ArgumentMatchers.anyFloat(), org.mockito.ArgumentMatchers.anyFloat());
        var runtime = new WorldEntityStrikesRuntime(id -> viewer, effects, server::isPrimaryThread);
        var result = runtime.strike(new WorldEntityFilteredStrikesContract.Request(
            new Strike(caster.getUniqueId(), WIDE, 2, 2, CONE), Optional.of(caster.getUniqueId())))
            .getCompletion().toCompletableFuture().join();
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, result.outcome());
        org.mockito.Mockito.verify(viewer).spawnParticle(org.mockito.ArgumentMatchers.eq(org.bukkit.Particle.SWEEP_ATTACK),
            org.mockito.ArgumentMatchers.any(Location.class), org.mockito.ArgumentMatchers.eq(1), org.mockito.ArgumentMatchers.eq(0d),
            org.mockito.ArgumentMatchers.eq(0d), org.mockito.ArgumentMatchers.eq(0d), org.mockito.ArgumentMatchers.eq(0d));
        org.mockito.Mockito.verify(viewer).playSound(org.mockito.ArgumentMatchers.any(Location.class),
            org.mockito.ArgumentMatchers.eq(org.bukkit.Sound.ENTITY_PLAYER_ATTACK_WEAK), org.mockito.ArgumentMatchers.eq(0.8f), org.mockito.ArgumentMatchers.eq(0.8f));
        runtime.close();
    }

    @Test void onlyTargetsInsideRangeAndAngleCountAndNeverTheCaster() {
        var ahead = zombie(0.5, 5);
        // The box edge nearest the axis sits 40 degrees off it: outside a 60-degree cone, inside a 90-degree one.
        var offAxis = zombie(0.5 + 0.3 + 4.5 * Math.tan(Math.toRadians(40)), 5);
        var beyond = zombie(0.5, 20);
        var behind = zombie(0.5, -5);
        assertEquals(List.of(ahead.getUniqueId()), select(WIDE, 16));
        assertEquals(List.of(ahead.getUniqueId(), offAxis.getUniqueId()), select(new EntityTargetShape.Cone(16, 90), 16));
        assertEquals(List.of(ahead.getUniqueId(), offAxis.getUniqueId(), beyond.getUniqueId()), select(new EntityTargetShape.Cone(24, 90), 16));
        // Even a hemisphere never reaches behind the caster, and never the caster itself.
        var hemisphere = select(new EntityTargetShape.Cone(32, 180), 16);
        assertFalse(hemisphere.contains(behind.getUniqueId())); assertFalse(hemisphere.contains(caster.getUniqueId()));
        // Players count while they can be hurt; creative and spectator players cannot.
        var survivor = player("Survivor", 0.5, 7);
        var creative = player("Builder", 0.5, 8); creative.setGameMode(GameMode.CREATIVE);
        var spectator = player("Watcher", 0.5, 9); spectator.setGameMode(GameMode.SPECTATOR);
        assertEquals(List.of(ahead.getUniqueId(), survivor.getUniqueId()), select(WIDE, 16));
        assertEquals(new Struck(AbilityOutcome.APPLIED, 2, 2, OptionalDouble.of(2), "Damaged 2 of 2 selected targets"), strike(WIDE, 16, 1));
        assertEquals(19, survivor.getHealth(), 1e-12); assertEquals(20, creative.getHealth(), 1e-12);
        assertEquals(20, offAxis.getHealth(), 1e-12); assertEquals(20, caster.getHealth(), 1e-12);
    }

    @Test void solidBlocksHideTargetsWhileALowWallDoesNot() {
        var target = zombie(0.5, 6);
        for (int x = -1; x <= 1; x++) for (int y = 64; y <= 66; y++) world.getBlockAt(x, y, 3).setType(Material.STONE);
        var hidden = strike(WIDE, 16, 2);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, hidden.outcome()); assertEquals(0, hidden.selected());
        assertEquals(20, target.getHealth(), 1e-12); assertTrue(observer.events.isEmpty(), "no hit through the wall");
        // Paper's trace skips fluids and passable blocks; the simulation here only knows whole solid blocks.
        assertEquals(FluidCollisionMode.NEVER, world.fluids); assertTrue(world.ignorePassable);
        // A knee-high wall leaves the part of the target the caster looks at in plain sight.
        for (int x = -1; x <= 1; x++) for (int y = 65; y <= 66; y++) world.getBlockAt(x, y, 3).setType(Material.AIR);
        assertEquals(AbilityOutcome.APPLIED, strike(WIDE, 16, 2).outcome());
        assertEquals(18, target.getHealth(), 1e-12);
    }

    @Test void theCapTakesTheNearestAndNeverTouchesTheRest() {
        var zombies = new ArrayList<PaperZombie>();
        for (int z = 6; z >= 2; z--) zombies.add(zombie(0.5, z));
        var nearest = zombies.reversed().subList(0, 3).stream().map(Entity::getUniqueId).toList();
        assertEquals(nearest, select(WIDE, 3));
        assertEquals(new Struck(AbilityOutcome.APPLIED, 3, 3, OptionalDouble.of(3), "Damaged 3 of 3 selected targets"), strike(WIDE, 3, 1));
        for (var zombie : zombies) assertEquals(nearest.contains(zombie.getUniqueId()) ? 19 : 20, zombie.getHealth(), 1e-12);
        assertEquals(3, observer.events.size());
    }

    @Test void deadImmuneDecorativeAndTheCastersOwnCompanionsTakeNoSlot() {
        var dead = zombie(0.5, 2); dead.setHealth(0);
        var immune = zombie(0.5, 3); immune.setInvulnerable(true);
        var stand = world.spawn(new Location(world, 0.5, 64, 4), ArmorStand.class);
        var ownPet = world.spawn(new Location(world, 0.5, 64, 5), Wolf.class); ownPet.setOwner(caster);
        var passenger = zombie(0.5, 5.5); caster.addPassenger(passenger);
        assertTrue(caster.getPassengers().contains(passenger));
        var owner = player("Owner", 5.5, -5);
        var theirPet = world.spawn(new Location(world, 0.5, 64, 7), Wolf.class); theirPet.setOwner(owner);
        var living = zombie(0.5, 8);
        assertTrue(stand.isValid() && ownPet.isTamed() && theirPet.isTamed());
        // Protection is not decided here: another player's pet is selected and its damage event decides.
        assertEquals(List.of(theirPet.getUniqueId(), living.getUniqueId()), select(WIDE, 2));
        var mount = zombie(0.5, 0.5); mount.addPassenger(caster);
        assertEquals(mount, caster.getVehicle());
        assertEquals(List.of(theirPet.getUniqueId(), living.getUniqueId()), select(WIDE, 16));
    }

    @Test void cancelledHitsLeaveAPartialStrikeAndAllCancelledIsCancelled() {
        var near = zombie(0.5, 3); var far = zombie(0.5, 6);
        var protectedIds = new ArrayList<UUID>(List.of(far.getUniqueId()));
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) {
                if (protectedIds.contains(event.getEntity().getUniqueId())) event.setCancelled(true);
            }
        }, plugin);
        assertEquals(new Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(2), "Damaged 1 of 2 selected targets; cancelled 1"),
            strike(WIDE, 16, 2));
        assertEquals(18, near.getHealth(), 1e-12); assertEquals(20, far.getHealth(), 1e-12);
        assertTrue(observer.events.getLast().isCancelled(), "the refused hit was still raised and observed");
        protectedIds.add(near.getUniqueId());
        var refused = strike(WIDE, 16, 2);
        assertEquals(new Struck(AbilityOutcome.CANCELLED, 2, 0, OptionalDouble.empty(), "Damaged 0 of 2 selected targets; cancelled 2"), refused);
        assertEquals(18, near.getHealth(), 1e-12); assertEquals(20, far.getHealth(), 1e-12);
    }

    @Test void aConeIntoNothingIsNoEligibleTargetAndRaisesNothing() {
        zombie(0.5, -5);
        assertEquals(List.of(), select(WIDE, 16));
        assertEquals(new Struck(AbilityOutcome.NO_ELIGIBLE_TARGET, 0, 0, OptionalDouble.empty(),
            "No eligible target in range, angle and line of sight"), strike(WIDE, 16, 2));
        assertTrue(observer.events.isEmpty());
    }

    @Test void theStrikeRunsInTheCallersFrameAndTheDepthCapStillHolds() {
        var target = zombie(0.5, 4);
        var item = new RuntimeResourceReference("theatron:item", "theatron:cone_staff");
        var root = AbilityCausation.root(item, Optional.of("cone"));
        var third = new AbilityCausation(root.chainId(), 3, Optional.empty(), Optional.of(item), Optional.of("cone"));
        assertEquals(AbilityOutcome.APPLIED, AbilityCausation.within(third, () -> strike(WIDE, 16, 1)).outcome());
        var generated = observer.frames.getLast().orElseThrow();
        assertEquals(4, generated.depth()); assertEquals(root.chainId(), generated.chainId());
        assertEquals(Optional.of(CONE), generated.ability());
        assertEquals(Optional.of(item), generated.item()); assertEquals(Optional.of("cone"), generated.binding());
        // Work admitted at depth 4 would generate depth 5: refused before selecting, with no event.
        var fourth = generated.admitting(item, Optional.of("cone"));
        int traces = world.traces;
        var refused = AbilityCausation.within(fourth, () -> strike(WIDE, 16, 1));
        assertEquals(AbilityOutcome.DENIED, refused.outcome()); assertTrue(refused.detail().contains("depth"));
        assertEquals(1, observer.events.size()); assertEquals(19, target.getHealth(), 1e-12);
        assertEquals(traces, world.traces, "a refused strike selects nothing");
    }

    @Test void aCasterWhoLeftIsStaleAndOneWhoDiesMidStrikeIsAttributedNothingMore() {
        var near = zombie(0.5, 3); var far = zombie(0.5, 6);
        Listener fatal = new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void thorns(EntityDamageByEntityEvent event) {
                if (event.getEntity().getUniqueId().equals(near.getUniqueId())) caster.setHealth(0);
            }
        };
        server.getPluginManager().registerEvents(fatal, plugin);
        assertEquals(new Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(2), "Damaged 1 of 2 selected targets; stale 1"),
            strike(WIDE, 16, 2));
        assertEquals(20, far.getHealth(), 1e-12);
        HandlerList.unregisterAll(fatal);
        var absent = player("Absent", 0.5, 0.5);
        absent.disconnect();
        assertEquals(List.of(), strikes.select(new Selection(absent.getUniqueId(), WIDE, 16)));
        var stale = strikes.strike(new Strike(absent.getUniqueId(), WIDE, 16, 2, CONE)).getCompletion().toCompletableFuture().join();
        assertEquals(AbilityOutcome.STALE, stale.outcome()); assertEquals(0, stale.selected());
        assertEquals(List.of(), strikes.select(new Selection(UUID.randomUUID(), WIDE, 16)));
    }

    @Test void selectionNeverLoadsAChunkAndSpendsAtMostSixtyFourTraces() {
        var beyond = zombie(0.5, 20);
        world.unloadChunk(0, 1);
        assertFalse(world.isChunkLoaded(0, 1)); assertTrue(beyond.isValid(), "still a candidate, only its chunk is unloaded");
        assertEquals(List.of(), select(new EntityTargetShape.Cone(24, 60), 16), "seen only through an unloaded chunk");
        assertEquals(0, world.traces, "no trace is attempted through an unloaded chunk");
        assertFalse(world.isChunkLoaded(0, 1));
        // Seventy candidates behind a wall: the nearest sixty-four are traced, then selection stops.
        for (int x = -1; x <= 1; x++) for (int y = 64; y <= 66; y++) world.getBlockAt(x, y, 2).setType(Material.STONE);
        for (int index = 0; index < 70; index++) zombie(0.5, 4 + index * 0.1);
        assertEquals(List.of(), select(WIDE, 16));
        assertEquals(WorldTargetSelection.MAX_TRACES, world.traces);
    }

    @Test void aLineSelectsAlongTheAxisWithinItsRadius() {
        var line = new EntityTargetShape.Line(10, 1);
        var onAxis = zombie(0.5, 5);
        var edge = zombie(0.5 + 1.2, 6); // box edge 0.9 from the axis
        zombie(0.5 + 1.5, 7);            // box edge 1.2 from the axis
        zombie(0.5, -3);
        zombie(0.5, 12);                 // box face 11.2 ahead, beyond reach
        assertEquals(List.of(onAxis.getUniqueId(), edge.getUniqueId()), select(line, 16));
        assertEquals(AbilityOutcome.APPLIED, strike(line, 16, 1).outcome());
        assertEquals(19, onAxis.getHealth(), 1e-12); assertEquals(19, edge.getHealth(), 1e-12);
    }

    @Test void aPaperFailureAfterAHitReportsWhatLandedAndBeforeAnyFailsTheOperation() {
        var near = zombie(0.5, 3);
        var broken = new BrokenZombie(server); broken.setLocation(new Location(world, 0.5, 64, 6)); server.registerEntity(broken);
        assertEquals(new Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(2), "Damaged 1 of 2 selected targets; failed 1"),
            strike(WIDE, 16, 2));
        near.remove();
        var failed = assertThrows(CompletionException.class, () -> strike(WIDE, 16, 2));
        assertEquals("Paper failure", failed.getCause().getMessage());
        assertTrue(AbilityCausation.current().isEmpty(), "a failing strike still closes its frame");
    }

    @Test void revokedAuthorityStopsEveryFurtherHitAndClosedOrOffThreadRuntimesRefuse() {
        var near = zombie(0.5, 3); var far = zombie(0.5, 6);
        var allowed = new AtomicBoolean(true);
        Listener revoke = new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void retire(EntityDamageByEntityEvent event) { allowed.set(false); }
        };
        server.getPluginManager().registerEvents(revoke, plugin);
        var operation = EffectInvocation.INSTANCE.invoke(() -> {
            if (!allowed.get()) throw new IllegalStateException("Invocation retired");
            return kotlin.Unit.INSTANCE;
        }, () -> strikes.strike(new Strike(caster.getUniqueId(), WIDE, 16, 2, CONE)));
        var struck = operation.getCompletion().toCompletableFuture().join();
        assertEquals(AbilityOutcome.PARTIAL, struck.outcome()); assertEquals(1, struck.applied());
        assertEquals(18, near.getHealth(), 1e-12); assertEquals(20, far.getHealth(), 1e-12);
        HandlerList.unregisterAll(revoke);
        var offThread = new WorldEntityStrikesRuntime(server::getPlayer, effects, () -> false);
        assertThrows(IllegalStateException.class, () -> offThread.select(new Selection(caster.getUniqueId(), WIDE, 1)));
        assertThrows(IllegalStateException.class, () -> offThread.strike(new Strike(caster.getUniqueId(), WIDE, 1, 1, CONE)));
        strikes.close();
        assertThrows(IllegalStateException.class, () -> select(WIDE, 1));
        assertThrows(IllegalStateException.class, () -> strikes.strike(new Strike(caster.getUniqueId(), WIDE, 1, 1, CONE)));
        assertEquals(18, near.getHealth(), 1e-12);
    }

    @Test void aThrustPushesEachTargetThatLostHealthAlongTheViewAfterTheHitsOwnKnockback() {
        var near = zombie(0.5, 3); var far = zombie(0.5, 6);
        // Paper applies a hit's vanilla knockback inside damage(); MockBukkit does not, so model it at MONITOR.
        var vanilla = new ArrayList<UUID>();
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void knockback(EntityDamageByEntityEvent event) {
                if (event.isCancelled()) return;
                vanilla.add(event.getEntity().getUniqueId());
                event.getEntity().setVelocity(new Vector(0, 0.36, -0.4));
            }
        }, plugin);
        var line = new EntityTargetShape.Line(10, 1);
        assertEquals(new Struck(AbilityOutcome.APPLIED, 2, 2, OptionalDouble.of(4), "Damaged 2 of 2 selected targets"),
            strikes.strike(new Strike(caster.getUniqueId(), line, 16, 2, THRUST, 1.5)).getCompletion().toCompletableFuture().join());
        assertEquals(List.of(near.getUniqueId(), far.getUniqueId()), vanilla, "each hit's own knockback ran first");
        for (var zombie : List.of(near, far)) assertVelocity(new Vector(0, WorldEntityStrikesRuntime.LIFT, 1.5), zombie.getVelocity());
        // A gentle push lifts no more than it pushes.
        strikes.strike(new Strike(caster.getUniqueId(), line, 1, 1, THRUST, 0.25)).getCompletion().toCompletableFuture().join();
        assertVelocity(new Vector(0, 0.25, 0.25), near.getVelocity());
        assertVelocity(new Vector(0, WorldEntityStrikesRuntime.LIFT, 1.5), far.getVelocity());
    }

    @Test void onlyHitsThatTookHealthArePushedAndAStrikeWithoutKnockbackPushesNobody() {
        var near = zombie(0.5, 3); var far = zombie(0.5, 6);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void protect(EntityDamageByEntityEvent event) {
                if (event.getEntity().getUniqueId().equals(far.getUniqueId())) event.setCancelled(true);
            }
        }, plugin);
        var line = new EntityTargetShape.Line(10, 1);
        var struck = strikes.strike(new Strike(caster.getUniqueId(), line, 16, 2, THRUST, 1)).getCompletion().toCompletableFuture().join();
        assertEquals(new Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(2), "Damaged 1 of 2 selected targets; cancelled 1"), struck);
        assertVelocity(new Vector(0, WorldEntityStrikesRuntime.LIFT, 1), near.getVelocity());
        assertVelocity(new Vector(), far.getVelocity());
        near.setVelocity(new Vector(0.1, 0, 0));
        assertEquals(AbilityOutcome.PARTIAL, strike(line, 16, 1).outcome());
        assertVelocity(new Vector(0.1, 0, 0), near.getVelocity());
        // A target the hit killed is not pushed.
        near.setHealth(1);
        assertEquals(AbilityOutcome.PARTIAL, strikes.strike(new Strike(caster.getUniqueId(), line, 16, 2, THRUST, 1))
            .getCompletion().toCompletableFuture().join().outcome());
        assertTrue(near.isDead()); assertVelocity(new Vector(0.1, 0, 0), near.getVelocity());
    }

    @Test void lookingStraightDownPushesAwayFromTheCaster() {
        var below = zombie(1.5, 0.5);
        below.setLocation(new Location(world, 1.5, 62, 0.5));
        caster.teleport(new Location(world, 0.5, 64, 0.5, 0, 90));
        var line = new EntityTargetShape.Line(4, 1);
        assertEquals(List.of(below.getUniqueId()), select(line, 1));
        strikes.strike(new Strike(caster.getUniqueId(), line, 1, 1, THRUST, 2)).getCompletion().toCompletableFuture().join();
        assertVelocity(new Vector(2, WorldEntityStrikesRuntime.LIFT, 0), below.getVelocity());
    }

    @Test void revokedAuthorityAfterAHitLeavesItStandingAndPushesNothingFurther() {
        var near = zombie(0.5, 3); var far = zombie(0.5, 6);
        var allowed = new AtomicBoolean(true);
        server.getPluginManager().registerEvents(new Listener() {
            @EventHandler(priority = EventPriority.MONITOR) public void retire(EntityDamageByEntityEvent event) { allowed.set(false); }
        }, plugin);
        var operation = EffectInvocation.INSTANCE.invoke(() -> {
            if (!allowed.get()) throw new IllegalStateException("Invocation retired");
            return kotlin.Unit.INSTANCE;
        }, () -> strikes.strike(new Strike(caster.getUniqueId(), new EntityTargetShape.Line(10, 1), 16, 2, THRUST, 1)));
        assertEquals(new Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(2),
            "Damaged 1 of 2 selected targets; not pushed 1; not attempted 1"), operation.getCompletion().toCompletableFuture().join());
        assertEquals(18, near.getHealth(), 1e-12); assertVelocity(new Vector(), near.getVelocity());
        assertEquals(20, far.getHealth(), 1e-12);
    }

    private static void assertVelocity(Vector expected, Vector actual) {
        assertEquals(expected.getX(), actual.getX(), 1e-9, actual.toString());
        assertEquals(expected.getY(), actual.getY(), 1e-9, actual.toString());
        assertEquals(expected.getZ(), actual.getZ(), 1e-9, actual.toString());
    }

    private List<UUID> select(EntityTargetShape shape, int cap) {
        return strikes.select(new Selection(caster.getUniqueId(), shape, cap));
    }

    private Struck strike(EntityTargetShape shape, int cap, double amount) {
        return strikes.strike(new Strike(caster.getUniqueId(), shape, cap, amount, CONE)).getCompletion().toCompletableFuture().join();
    }

    private PaperZombie zombie(double x, double z) {
        var zombie = new PaperZombie(server);
        zombie.setLocation(new Location(world, x, 64, z));
        server.registerEntity(zombie);
        return zombie;
    }

    private PaperPlayer player(String name, double x, double z) {
        var player = new PaperPlayer(server, name);
        server.addPlayer(player);
        player.teleport(new Location(world, x, 64, z, 0, 0));
        return player;
    }

    /** Paper traces block collision shapes natively; MockBukkit does not. Sampled, for whole-block walls. */
    static final class TracingWorld extends WorldMock {
        int traces;
        FluidCollisionMode fluids;
        boolean ignorePassable;
        TracingWorld() { super(Material.GRASS_BLOCK, 3); setName("strikes"); }
        @Override public RayTraceResult rayTraceBlocks(Location start, Vector direction, double maxDistance,
                                                       FluidCollisionMode fluidCollisionMode, boolean ignorePassableBlocks) {
            traces++; fluids = fluidCollisionMode; ignorePassable = ignorePassableBlocks;
            Vector step = direction.clone().normalize().multiply(0.05);
            Vector position = start.toVector();
            for (double travelled = 0; travelled <= maxDistance; travelled += 0.05, position.add(step)) {
                var block = getBlockAt(position.getBlockX(), position.getBlockY(), position.getBlockZ());
                if (block.getType().isSolid()) return new RayTraceResult(position.clone(), block, BlockFace.SELF);
            }
            return null;
        }
    }

    static final class BrokenZombie extends ZombieMock {
        BrokenZombie(ServerMock server) { super(server, UUID.randomUUID()); }
        @Override public void damage(double amount, Entity source) { throw new IllegalStateException("Paper failure"); }
    }
}
