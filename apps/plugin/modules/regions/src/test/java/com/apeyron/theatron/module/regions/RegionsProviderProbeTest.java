package com.apeyron.theatron.module.regions;

import com.sk89q.worldguard.internal.platform.WorldGuardPlatform;
import com.sk89q.worldguard.protection.managers.RegionManager;
import com.sk89q.worldguard.protection.regions.RegionContainer;
import com.sk89q.worldguard.session.SessionManager;
import com.sk89q.worldedit.bukkit.WorldEditPlugin;
import org.bukkit.World;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;

import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

final class RegionsProviderProbeTest {
    private ServerMock server;
    private World world;

    @BeforeEach
    void setUp() {
        server = MockBukkit.mock();
        world = server.addSimpleWorld("theatron-probe");
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void worldEditProbeAdaptsARealLoadedWorldAndExercisesPublicVectors() {
        var result = withWorldEditPlugin(() -> RegionsProviderProbe.worldEdit(List.of(world)));

        assertTrue(result.usable(), result.reason());
    }

    @Test
    void worldGuardProbeReadsPlatformContainerManagerAndFlagsWithoutPersistingAnything() throws Exception {
        WorldGuardPlatform platform = mock(WorldGuardPlatform.class);
        RegionContainer container = mock(RegionContainer.class);
        RegionManager manager = mock(RegionManager.class);
        when(platform.getRegionContainer()).thenReturn(container);
        when(platform.getSessionManager()).thenReturn(mock(SessionManager.class));
        when(container.get(any())).thenReturn(manager);
        when(manager.getRegions()).thenReturn(Map.of());

        var result = withWorldEditPlugin(
            () -> RegionsProviderProbe.worldGuard(platform, List.of(world)));

        assertTrue(result.usable(), result.reason());
        verify(manager).getRegions();
        verify(manager, never()).save();
        verify(manager, never()).saveChanges();
        verify(manager, never()).setRegions(any(Map.class));
    }

    @Test
    void probesFailClosedWhenNoRealWorldOrRegionManagerIsAvailable() {
        assertFalse(RegionsProviderProbe.worldEdit(List.of()).usable());

        WorldGuardPlatform platform = mock(WorldGuardPlatform.class);
        RegionContainer container = mock(RegionContainer.class);
        when(platform.getRegionContainer()).thenReturn(container);
        when(platform.getSessionManager()).thenReturn(mock(SessionManager.class));
        when(container.get(any())).thenReturn(null);

        var result = withWorldEditPlugin(
            () -> RegionsProviderProbe.worldGuard(platform, List.of(world)));

        assertFalse(result.usable());
        assertTrue(result.reason().contains("Region manager"), result.reason());
    }

    @Test
    void providerLinkageErrorsBecomeBoundedProbeFailures() {
        WorldGuardPlatform platform = mock(WorldGuardPlatform.class);
        when(platform.getSessionManager()).thenReturn(mock(SessionManager.class));
        when(platform.getRegionContainer()).thenThrow(new NoSuchMethodError("changed upstream API"));

        var result = RegionsProviderProbe.worldGuard(platform, List.of(world));

        assertFalse(result.usable());
        assertTrue(result.reason().contains("NoSuchMethodError"), result.reason());
        assertTrue(result.reason().length() <= 500);
    }

    private static <T> T withWorldEditPlugin(Supplier<T> action) {
        try {
            var instance = WorldEditPlugin.class.getDeclaredField("INSTANCE");
            instance.setAccessible(true);
            Object previous = instance.get(null);
            instance.set(null, mock(WorldEditPlugin.class));
            try {
                return action.get();
            } finally {
                instance.set(null, previous);
            }
        } catch (ReflectiveOperationException failure) {
            throw new AssertionError("Could not arrange the external WorldEdit test boundary", failure);
        }
    }
}
