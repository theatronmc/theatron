package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.sk89q.worldedit.bukkit.WorldEditPlugin;
import com.sk89q.worldguard.WorldGuard;
import com.sk89q.worldguard.internal.platform.WorldGuardPlatform;
import com.sk89q.worldguard.protection.managers.RegionManager;
import com.sk89q.worldguard.protection.regions.RegionContainer;
import com.sk89q.worldguard.session.SessionManager;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class RegionsModuleProviderContractTest {
    private WorldGuardPlatform previousPlatform;
    private java.lang.reflect.Field worldGuardPlatformField;
    private java.lang.reflect.Field worldEditInstance;
    private Object previousWorldEditPlugin;

    @BeforeEach
    void setUp() throws Exception {
        var server = MockBukkit.mock();
        server.addSimpleWorld("regions-contract");

        WorldGuardPlatform platform = mock(WorldGuardPlatform.class);
        RegionContainer container = mock(RegionContainer.class);
        RegionManager manager = mock(RegionManager.class);
        when(platform.getRegionContainer()).thenReturn(container);
        when(platform.getSessionManager()).thenReturn(mock(SessionManager.class));
        when(container.get(any())).thenReturn(manager);
        when(manager.getRegions()).thenReturn(Map.of());
        worldGuardPlatformField = WorldGuard.class.getDeclaredField("platform");
        worldGuardPlatformField.setAccessible(true);
        previousPlatform = (WorldGuardPlatform) worldGuardPlatformField.get(WorldGuard.getInstance());
        WorldGuard.getInstance().setPlatform(platform);

        worldEditInstance = WorldEditPlugin.class.getDeclaredField("INSTANCE");
        worldEditInstance.setAccessible(true);
        previousWorldEditPlugin = worldEditInstance.get(null);
        worldEditInstance.set(null, mock(WorldEditPlugin.class));
    }

    @AfterEach
    void tearDown() throws Exception {
        if (worldEditInstance != null) worldEditInstance.set(null, previousWorldEditPlugin);
        if (worldGuardPlatformField != null) {
            worldGuardPlatformField.set(WorldGuard.getInstance(), previousPlatform);
        }
        MockBukkit.unmock();
    }

    @Test
    void routesEachDeclaredCapabilityToItsBoundedProviderProbe() {
        RegionsModule module = new RegionsModule();

        assertTrue(module.probeProvider(ProviderCapabilities.WORLD_EDIT_API_V7).usable());
        assertTrue(module.probeProvider(ProviderCapabilities.WORLD_GUARD_API_V7).usable());
        assertFalse(module.probeProvider(ProviderCapabilities.LUCK_PERMS_API_V5).usable());
    }
}
