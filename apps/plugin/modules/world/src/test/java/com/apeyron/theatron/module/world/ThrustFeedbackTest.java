package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.EntityTargetShape;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Strike;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Struck;
import java.util.OptionalDouble;
import java.util.UUID;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Location;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.bukkit.util.RayTraceResult;
import org.bukkit.util.Vector;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class ThrustFeedbackTest {
    @Test void missHasBoundedDirectionalTrailAndDifferentSoundFromAConfirmedHit() {
        var world = mock(World.class); var player = caster(world);
        var request = request("theatron:combat.thrust", new EntityTargetShape.Line(32, 0.5));
        ThrustFeedback.show(player, request, miss());
        var positions = org.mockito.ArgumentCaptor.forClass(Location.class);
        verify(player, times(64)).spawnParticle(eq(Particle.END_ROD), positions.capture(), eq(1), eq(0d), eq(0d), eq(0d), eq(0d));
        assertEquals(0.5, positions.getAllValues().getFirst().getZ(), 1e-9);
        assertEquals(32, positions.getAllValues().getLast().getZ(), 1e-9);
        assertTrue(positions.getAllValues().stream().allMatch(point -> point.getX() == 0 && point.getY() == 65.6));
        verify(player).playSound(any(Location.class), eq(Sound.ENTITY_PLAYER_ATTACK_WEAK), eq(0.7f), eq(0.8f));
        ThrustFeedback.show(player, request, new Struck(AbilityOutcome.PARTIAL, 2, 1, OptionalDouble.of(2), "one confirmed hit"));
        verify(player).playSound(any(Location.class), eq(Sound.ENTITY_PLAYER_ATTACK_STRONG), eq(0.7f), eq(1.2f));
    }

    @Test void trailStopsAtSolidObstructionAndNeverBroadcastsToOtherPlayers() {
        var world = mock(World.class); var player = caster(world);
        when(world.rayTraceBlocks(any(Location.class), any(Vector.class), eq(8d), eq(FluidCollisionMode.NEVER), eq(true)))
            .thenReturn(new RayTraceResult(new Vector(0, 65.6, 1.2)));
        ThrustFeedback.show(player, request("theatron:combat.thrust", new EntityTargetShape.Line(8, 1)), miss());
        verify(player, times(2)).spawnParticle(eq(Particle.END_ROD), any(Location.class), eq(1), eq(0d), eq(0d), eq(0d), eq(0d));
        verify(world).rayTraceBlocks(any(Location.class), any(Vector.class), eq(8d), eq(FluidCollisionMode.NEVER), eq(true));
        verify(world, atLeastOnce()).isChunkLoaded(anyInt(), anyInt());
        verifyNoMoreInteractions(world);
    }

    @Test void unloadedChunksSuppressTracingAndParticlesWithoutSuppressingTheMissSound() {
        var world = mock(World.class); var player = caster(world);
        when(world.isChunkLoaded(0, 1)).thenReturn(false);
        ThrustFeedback.show(player, request("theatron:combat.thrust", new EntityTargetShape.Line(32, 0.5)), miss());
        verify(world, never()).rayTraceBlocks(any(Location.class), any(Vector.class), anyDouble(), any(FluidCollisionMode.class), anyBoolean());
        verify(player, never()).spawnParticle(any(Particle.class), any(Location.class), anyInt(), anyDouble(), anyDouble(), anyDouble(), anyDouble());
        verify(player).playSound(any(Location.class), eq(Sound.ENTITY_PLAYER_ATTACK_WEAK), anyFloat(), anyFloat());
    }

    @Test void otherAbilitiesAndPresentationFailuresDoNotChangeGameplay() {
        var world = mock(World.class); var player = caster(world);
        ThrustFeedback.show(player, request("theatron:combat.cone", new EntityTargetShape.Cone(8, 90)), miss());
        verify(player, never()).getEyeLocation();
        doThrow(new IllegalStateException("Client presentation unavailable")).when(player).spawnParticle(
            eq(Particle.END_ROD), any(Location.class), eq(1), eq(0d), eq(0d), eq(0d), eq(0d));
        assertDoesNotThrow(() -> ThrustFeedback.show(player, request("theatron:combat.thrust", new EntityTargetShape.Line(8, 1)), miss()));
    }

    private static Player caster(World world) {
        when(world.isChunkLoaded(anyInt(), anyInt())).thenReturn(true);
        var player = mock(Player.class);
        when(player.getEyeLocation()).thenAnswer(ignored -> new Location(world, 0, 65.6, 0, 0, 0));
        when(player.getWorld()).thenReturn(world);
        return player;
    }
    private static Strike request(String ability, EntityTargetShape shape) { return new Strike(UUID.randomUUID(), shape, 2, 2, ability); }
    private static Struck miss() { return new Struck(AbilityOutcome.NO_ELIGIBLE_TARGET, 0, 0, OptionalDouble.empty(), "miss"); }
}
