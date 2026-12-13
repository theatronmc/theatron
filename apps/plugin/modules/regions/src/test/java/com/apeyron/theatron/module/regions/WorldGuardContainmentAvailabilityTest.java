package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.sk89q.worldguard.WorldGuard;
import com.sk89q.worldguard.internal.platform.WorldGuardPlatform;
import com.sk89q.worldguard.protection.regions.RegionContainer;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class WorldGuardContainmentAvailabilityTest {
    @Test void missingWorldAndMissingManagerCannotMasqueradeAsOutside() throws Exception {
        var server = MockBukkit.mock();
        var platformField = WorldGuard.class.getDeclaredField("platform");
        platformField.setAccessible(true);
        var previous = platformField.get(WorldGuard.getInstance());
        var worldEditField = com.sk89q.worldedit.bukkit.WorldEditPlugin.class.getDeclaredField("INSTANCE");
        worldEditField.setAccessible(true);
        var previousWorldEdit = worldEditField.get(null);
        try {
            worldEditField.set(null, mock(com.sk89q.worldedit.bukkit.WorldEditPlugin.class));
            var platform = mock(WorldGuardPlatform.class);
            when(platform.getRegionContainer()).thenReturn(mock(RegionContainer.class));
            WorldGuard.getInstance().setPlatform(platform);
            var provider = new WorldGuardRegionProvider();
            assertThrows(IllegalStateException.class, () -> provider.containing(new RegionProvider.Position("absent", 0, 70, 0)));
            server.addSimpleWorld("loaded");
            assertThrows(IllegalStateException.class, () -> provider.containing(new RegionProvider.Position("loaded", 0, 70, 0)));
        } finally {
            worldEditField.set(null, previousWorldEdit);
            platformField.set(WorldGuard.getInstance(), previous);
            MockBukkit.unmock();
        }
    }
}
