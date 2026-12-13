package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class RegionReadModuleLifecycleTest {
    @TempDir Path directory;
    @Test void moduleClosesReadBoundaryBeforeNotifyingCapabilityRevocation() {
        MockBukkit.mock();
        try {
            var context = mock(ModuleContext.class, RETURNS_DEEP_STUBS);
            when(context.dataFolder()).thenReturn(directory.toFile());
            when(context.logger()).thenReturn(Logger.getLogger("region-lifecycle-test"));
            Map<String, Object> capabilities = new HashMap<>();
            var revoked = new AtomicBoolean();
            when(context.capabilities().provide(any(), any())).thenAnswer(invocation -> {
                Capability<?> capability = invocation.getArgument(0);
                Object implementation = invocation.getArgument(1);
                capabilities.put(capability.id(), implementation);
                return (Registration) () -> {
                    if (implementation instanceof RegionReadContract reads) {
                        assertThrows(IllegalStateException.class, () -> reads.contains(
                            new RuntimeResourceReference(RegionReadContract.REGION_KIND, "unknown"), new BlockPosition(UUID.randomUUID(), 0, 70, 0)));
                        revoked.set(true);
                    }
                    capabilities.remove(capability.id());
                };
            });
            var module = new RegionsModule();
            module.onLoad(context); module.onEnable();
            assertInstanceOf(RegionReadContract.class, capabilities.get(RegionReadContract.CAPABILITY.id()));
            module.onDisable();
            assertTrue(revoked.get());
            assertFalse(capabilities.containsKey(RegionReadContract.CAPABILITY.id()));
            assertTrue(capabilities.isEmpty());
        } finally { MockBukkit.unmock(); }
    }
}
