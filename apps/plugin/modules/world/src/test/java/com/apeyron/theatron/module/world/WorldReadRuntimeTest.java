package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldLocation;
import java.util.UUID;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorldReadRuntimeTest {
    @Test void copiesLiveLocationsAndRefusesStaleOrOffThreadReads() {
        var player = mock(Player.class); var world = mock(World.class); var playerId = UUID.randomUUID(); var worldId = UUID.randomUUID();
        when(world.getUID()).thenReturn(worldId); when(player.isOnline()).thenReturn(true);
        var position = new Location(world, 1.25, 65, -2.5, 90, -30);
        when(player.getLocation()).thenReturn(position);
        var reads = new WorldReadRuntime(id -> id.equals(playerId) ? player : null, () -> true);
        var captured = reads.playerLocation(playerId).orElseThrow();
        assertEquals(new WorldLocation(worldId, 1.25, 65, -2.5, 90, -30), captured);
        position.setX(18);
        assertEquals(1.25, captured.x()); assertEquals(18, reads.playerLocation(playerId).orElseThrow().x());
        assertTrue(reads.playerLocation(null).isEmpty()); assertTrue(reads.playerLocation(UUID.randomUUID()).isEmpty());
        when(player.isOnline()).thenReturn(false); assertTrue(reads.playerLocation(playerId).isEmpty());
        reads.close(); assertThrows(IllegalStateException.class, () -> reads.playerLocation(playerId));
        assertThrows(IllegalStateException.class, () -> new WorldReadRuntime(id -> player, () -> false).playerLocation(playerId));
    }
}
