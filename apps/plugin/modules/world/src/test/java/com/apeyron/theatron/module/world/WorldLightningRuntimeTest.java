package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldLightningContract.Strike;
import com.apeyron.theatron.api.world.WorldLightningContract.Struck;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletionException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.LightningStrike;
import org.bukkit.entity.Player;
import org.bukkit.util.RayTraceResult;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * MockBukkit implements neither block ray traces nor lightning on either target, so these tests drive
 * the runtime against Mockito doubles of the Paper surface. What Paper itself does with a bolt (fire,
 * transformation, protection events, kill credit) is checked live under Ticket 19.
 */
class WorldLightningRuntimeTest {
    private static final String ABILITY = "theatron:combat.lightning";
    private static final Vector POINT = new Vector(10.5, 64, -3.25);

    private final World world = mock(World.class);
    private final Player player = mock(Player.class);
    private final UUID playerId = UUID.randomUUID();
    private final List<Location> struck = new ArrayList<>();
    private final List<LightningStrike> bolts = new ArrayList<>();
    private final List<Optional<AbilityCausation>> frames = new ArrayList<>();
    private final ArrayDeque<Double> rolls = new ArrayDeque<>();
    private boolean standing = true;

    WorldLightningRuntimeTest() {
        when(player.isOnline()).thenReturn(true);
        when(player.getWorld()).thenReturn(world);
        when(player.getEyeLocation()).thenReturn(new Location(world, 10.5, 65.62, -8, 0, 20));
        when(world.rayTraceBlocks(any(Location.class), any(Vector.class), anyDouble(), any(FluidCollisionMode.class), anyBoolean()))
            .thenReturn(new RayTraceResult(POINT, mock(Block.class), BlockFace.UP));
        when(world.isChunkLoaded(anyInt(), anyInt())).thenReturn(true);
        when(world.strikeLightning(any(Location.class))).thenAnswer(call -> bolt(call.getArgument(0)));
        when(world.strikeLightningEffect(any(Location.class))).thenAnswer(call -> bolt(call.getArgument(0)));
    }

    private LightningStrike bolt(Location at) {
        struck.add(at); frames.add(AbilityCausation.current());
        var bolt = mock(LightningStrike.class);
        when(bolt.isValid()).thenReturn(standing);
        bolts.add(bolt);
        return bolt;
    }

    private WorldLightningRuntime runtime() {
        return new WorldLightningRuntime(id -> id.equals(playerId) ? player : null, () -> true,
            () -> rolls.isEmpty() ? 0.5 : rolls.removeFirst());
    }

    private Struck strike(WorldLightningRuntime runtime, Strike request) {
        return runtime.strike(request).getCompletion().toCompletableFuture().join();
    }

    private Strike request(int strikes, double spread, boolean damaging) {
        return new Strike(playerId, 24, strikes, spread, damaging, ABILITY);
    }

    @Test void damagingStrikesAreVanillaBoltsAttributedToThePlayerAroundTheOriginalPoint() {
        // Angle roll 0.25 is a quarter turn (+Z); distance roll 1 is the full radius; then the default 0.5s.
        rolls.addAll(List.of(0.25, 1.0, 0.0, 0.0));
        var result = strike(runtime(), request(3, 2, true));
        assertEquals(new Struck(AbilityOutcome.APPLIED, 3, "applied"), result);
        var eye = player.getEyeLocation();
        verify(world).rayTraceBlocks(eye, eye.getDirection(), 24, FluidCollisionMode.NEVER, true);
        assertEquals(10.5, struck.get(0).getX(), 1e-9); assertEquals(64, struck.get(0).getY(), 1e-9);
        assertEquals(-1.25, struck.get(0).getZ(), 1e-9);
        assertEquals(new Vector(10.5, 64, -3.25), struck.get(1).toVector());
        for (var at : struck) {
            assertSame(world, at.getWorld());
            // Each strike is placed from the original point, never from the previous strike.
            assertTrue(at.toVector().distance(POINT) <= 2 + 1e-9, at.toString());
        }
        for (var bolt : bolts) verify(bolt).setCausingPlayer(player);
        verify(world, never()).strikeLightningEffect(any());
    }

    @Test void visualStrikesHarmNothingAndNameNoCause() {
        assertEquals(new Struck(AbilityOutcome.APPLIED, 2, "applied"), strike(runtime(), request(2, 0, false)));
        verify(world, times(2)).strikeLightningEffect(any());
        verify(world, never()).strikeLightning(any());
        for (var bolt : bolts) verify(bolt, never()).setCausingPlayer(any());
        for (var at : struck) assertEquals(POINT, at.toVector());
    }

    @Test void cancelledOrUnloadedStrikesArePartialOrCancelled() {
        standing = false;
        assertEquals(Struck.refused(AbilityOutcome.CANCELLED, "Every strike was cancelled or fell in an unloaded chunk"),
            strike(runtime(), request(2, 0, true)));
        standing = true;
        struck.clear();
        // A strike falling in an unloaded chunk is skipped, never loaded.
        when(world.isChunkLoaded(anyInt(), anyInt())).thenReturn(true, false);
        var partial = strike(runtime(), request(2, 4, true));
        assertEquals(new Struck(AbilityOutcome.PARTIAL, 1, "Some strikes were cancelled or fell in unloaded chunks"), partial);
        assertEquals(1, struck.size());
    }

    @Test void noBlockWithinRangeOrAnUnavailablePlayerStrikesNothing() {
        when(world.rayTraceBlocks(any(Location.class), any(Vector.class), anyDouble(), any(FluidCollisionMode.class), anyBoolean()))
            .thenReturn(null);
        assertEquals(Struck.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No block within range to strike"),
            strike(runtime(), request(3, 1, true)));
        when(world.rayTraceBlocks(any(Location.class), any(Vector.class), anyDouble(), any(FluidCollisionMode.class), anyBoolean()))
            .thenReturn(new RayTraceResult(POINT));
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, strike(runtime(), request(3, 1, true)).outcome());
        var stale = Struck.refused(AbilityOutcome.STALE, "The player is unavailable");
        assertEquals(stale, strike(runtime(), new Strike(UUID.randomUUID(), 24, 1, 0, true, ABILITY)));
        when(player.isOnline()).thenReturn(false);
        assertEquals(stale, strike(runtime(), request(1, 0, true)));
        when(player.isOnline()).thenReturn(true); when(player.isDead()).thenReturn(true);
        assertEquals(stale, strike(runtime(), request(1, 0, true)));
        assertTrue(struck.isEmpty());
    }

    @Test void strikesRunOneLevelDeeperAndTheCapDeniesBeforeAnythingIsResolved() {
        var root = AbilityCausation.root(new RuntimeResourceReference("theatron:item", "item:staff"), Optional.of("zap"));
        assertEquals(AbilityOutcome.APPLIED, AbilityCausation.within(root, () -> strike(runtime(), request(1, 0, true))).outcome());
        var frame = frames.getFirst().orElseThrow();
        assertEquals(root.chainId(), frame.chainId()); assertEquals(1, frame.depth());
        assertEquals(Optional.of(ABILITY), frame.ability()); assertEquals(root.item(), frame.item());
        assertTrue(AbilityCausation.current().isEmpty());
        // With no frame at all the strike starts its own chain, as confirmed damage does.
        strike(runtime(), request(1, 0, true));
        assertEquals(1, frames.get(1).orElseThrow().depth());
        var deepest = new AbilityCausation(UUID.randomUUID(), AbilityCausation.MAX_DEPTH, Optional.of("theatron:combat.bleed"),
            Optional.empty(), Optional.empty());
        clearInvocations(world);
        assertEquals(Struck.refused(AbilityOutcome.DENIED, "Recursion depth would exceed 4; nothing was struck"),
            AbilityCausation.within(deepest, () -> strike(runtime(), request(1, 0, true))));
        verify(world, never()).rayTraceBlocks(any(Location.class), any(Vector.class), anyDouble(), any(FluidCollisionMode.class), anyBoolean());
        assertEquals(2, struck.size());
    }

    @Test void retiredInvocationsClosedRuntimesAndOtherThreadsStrikeNothing() {
        var allowed = new AtomicBoolean(true);
        when(world.rayTraceBlocks(any(Location.class), any(Vector.class), anyDouble(), any(FluidCollisionMode.class), anyBoolean()))
            .thenAnswer(call -> { allowed.set(false); return new RayTraceResult(POINT, mock(Block.class), BlockFace.UP); });
        var runtime = runtime();
        var operation = EffectInvocation.INSTANCE.invoke(() -> {
            if (!allowed.get()) throw new IllegalStateException("Invocation retired"); return kotlin.Unit.INSTANCE;
        }, () -> runtime.strike(request(3, 0, true)));
        var failure = assertThrows(CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
        assertEquals("Invocation retired", failure.getCause().getMessage());
        assertTrue(struck.isEmpty());
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.strike(request(1, 0, true)));
        var offThread = new WorldLightningRuntime(id -> player, () -> false, () -> 0.5);
        assertThrows(IllegalStateException.class, () -> offThread.strike(request(1, 0, true)));
        assertTrue(struck.isEmpty());
    }

    @Test void requestsAndResultsKeepTheirBounds() {
        for (int[] bounds : new int[][] {{0, 1}, {33, 1}, {24, 0}, {24, 9}})
            assertThrows(IllegalArgumentException.class, () -> new Strike(playerId, bounds[0], bounds[1], 0, true, ABILITY));
        for (double spread : new double[] {-0.1, 4.01, Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Strike(playerId, 24, 1, spread, true, ABILITY));
        assertThrows(IllegalArgumentException.class, () -> new Strike(playerId, 24, 1, 0, true, "lightning"));
        assertThrows(NullPointerException.class, () -> new Strike(null, 24, 1, 0, true, ABILITY));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 0, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.CANCELLED, 1, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.FAILED, 0, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.INSUFFICIENT_RESOURCE, 0, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Struck(AbilityOutcome.APPLIED, 9, "x"));
    }
}
