package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import java.nio.file.Path;
import java.util.logging.Logger;
import org.bukkit.event.Listener;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** WorldModule's own wiring of the block-operation seam; its behaviour is proven in WorldBlockOperationsRuntimeTest. */
class WorldBlockOperationsModuleTest {
    @Test void theModuleProvidesTheRuntimeRegistersItsLifecycleListenerAndClosesItOnDisable(@TempDir Path directory) {
        var server = MockBukkit.mock();
        try {
            server.addSimpleWorld("world");
            var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
            when(context.dataFolder()).thenReturn(directory.toFile());
            when(context.logger()).thenReturn(Logger.getLogger("world-block-operations-test"));
            var module = new WorldModule(); module.onLoad(context); module.onEnable();
            var provided = org.mockito.ArgumentCaptor.forClass(WorldBlockOperationsContract.class);
            verify(context.capabilities()).provide(eq(WorldBlockOperationsContract.CAPABILITY), provided.capture());
            // Logout and world change cancel jobs, so the provided runtime is also a registered listener.
            verify(context.listeners()).register((Listener) provided.getValue());
            // Its tick reports feed the read-only `block-operations status` view, closed with the module.
            var status = org.mockito.ArgumentCaptor.forClass(com.mojang.brigadier.builder.LiteralArgumentBuilder.class);
            verify(context.commands()).contribute(status.capture());
            assertEquals("block-operations", status.getValue().getLiteral());
            var player = server.addPlayer();
            var request = new WorldBlockOperationsContract.AreaBreak(player.getUniqueId(),
                new BlockPosition(player.getWorld().getUID(), 0, 64, 0), 1, 1, WorldBlockOperationsContract.Mineable.ANY,
                "theatron:farming.area-mining");
            module.onDisable();
            assertThrows(IllegalStateException.class, () -> provided.getValue().breakArea(request));
        } finally { MockBukkit.unmock(); }
    }

    @Test void theModuleProvidesExplosionsForItemProjectilesAndClosesThemOnDisable(@TempDir Path directory) {
        var server = MockBukkit.mock();
        try {
            server.addSimpleWorld("world");
            var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
            when(context.dataFolder()).thenReturn(directory.toFile());
            when(context.logger()).thenReturn(Logger.getLogger("world-explosions-test"));
            var module = new WorldModule(); module.onLoad(context); module.onEnable();
            var provided = org.mockito.ArgumentCaptor.forClass(com.apeyron.theatron.api.world.WorldExplosionContract.class);
            verify(context.capabilities()).provide(eq(com.apeyron.theatron.api.world.WorldExplosionContract.CAPABILITY), provided.capture());
            var player = server.addPlayer();
            var request = new com.apeyron.theatron.api.world.WorldExplosionContract.Explosion(player.getUniqueId(),
                new com.apeyron.theatron.api.world.WorldLocation(player.getWorld().getUID(), 0, 64, 0, 0, 0), java.util.Optional.empty(),
                com.apeyron.theatron.api.world.ExplosiveProjectile.FIREBALL, 0, false, "theatron:combat.projectile");
            assertEquals(com.apeyron.theatron.api.ability.AbilityOutcome.NO_ELIGIBLE_TARGET,
                provided.getValue().explode(request, () -> true).outcome());
            module.onDisable();
            assertThrows(IllegalStateException.class, () -> provided.getValue().explode(request, () -> true));
        } finally { MockBukkit.unmock(); }
    }
}
