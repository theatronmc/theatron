package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldEffectsContract;
import com.apeyron.theatron.api.world.WorldLocation;
import java.util.UUID;
import org.bukkit.Location;
import org.bukkit.Particle;
import org.bukkit.World;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorldEffectsRuntimeTest {
    @Test void usesCapturedLocationWithoutResolvingAnOnlinePlayer() {
        var world = mock(World.class); var id = UUID.randomUUID(); var player = UUID.randomUUID();
        var point = new WorldLocation(id, 12.5, 70, -4.5, 90, 0);
        var effects = new WorldEffectsRuntime(key -> key.equals(id) ? world : null, () -> true);
        assertEquals(WorldEffectsContract.Result.APPLIED, effects.submit(new WorldEffectsContract.Lightning(player, point)).getCompletion().toCompletableFuture().join());
        verify(world).strikeLightningEffect(new Location(world, 12.5, 70, -4.5, 90, 0));
        assertEquals(WorldEffectsContract.Result.APPLIED, effects.submit(new WorldEffectsContract.Particles(player, point, "flame", 20)).getCompletion().toCompletableFuture().join());
        verify(world).spawnParticle(Particle.FLAME, new Location(world, 12.5, 70, -4.5, 90, 0), 20);
        clearInvocations(world);
        for (String invalid : new String[] {"MISSING", "BLOCK"})
            assertEquals(WorldEffectsContract.Result.REJECTED, effects.submit(new WorldEffectsContract.Particles(player, point, invalid, 20)).getCompletion().toCompletableFuture().join());
        assertEquals(WorldEffectsContract.Result.REJECTED, effects.submit(new WorldEffectsContract.Lightning(player,
            new WorldLocation(UUID.randomUUID(), 0, 0, 0, 0, 0))).getCompletion().toCompletableFuture().join());
        verifyNoInteractions(world);
        effects.close(); assertThrows(IllegalStateException.class, () -> effects.submit(new WorldEffectsContract.Lightning(player, point)));
        var offThread = new WorldEffectsRuntime(key -> world, () -> false);
        assertThrows(IllegalStateException.class, () -> offThread.submit(new WorldEffectsContract.Lightning(player, point)));
        assertThrows(IllegalArgumentException.class, () -> new WorldEffectsContract.Particles(player, point, "FLAME", 4097));
    }
}
