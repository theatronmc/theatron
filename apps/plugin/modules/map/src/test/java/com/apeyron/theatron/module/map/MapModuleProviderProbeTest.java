package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderProbePlan;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.bukkit.plugin.Plugin;
import java.lang.reflect.Proxy;

final class MapModuleProviderProbeTest {
    @Test
    void dynmapCapabilityProbeCachesTheExactAdapterOnlyAfterPreparedVerification() throws Exception {
        AtomicInteger selections = new AtomicInteger();
        MapProvider selected = DynmapMapProvider.forTesting(
            Path.of("tiles"), "flat", "png", 128, 32);
        Plugin exact = plugin();
        java.util.concurrent.atomic.AtomicReference<Plugin> probed = new java.util.concurrent.atomic.AtomicReference<>();
        MapModule module = new MapModule((context, selectedPlugin, accept) -> {
            selections.incrementAndGet();
            probed.set(selectedPlugin);
            return ProviderProbePlan.async(() -> () -> {
                accept.accept(selected);
                return ProviderProbeResult.passed();
            });
        });
        module.onLoad(null);

        var plan = module.planProviderProbe(ProviderCapabilities.DYNMAP_API_V3, exact);
        var prepared = plan.prepare();

        assertThrows(IllegalStateException.class, module::selectedProvider);
        var result = prepared.verify();
        assertTrue(result.usable());
        assertSame(selected, module.selectedProvider());
        assertSame(exact, probed.get());
        assertTrue(selections.get() == 1);
    }

    @Test
    void unrelatedProviderCapabilityIsRejectedWithoutTouchingDynmap() throws Exception {
        AtomicInteger selections = new AtomicInteger();
        MapModule module = new MapModule((context, selectedPlugin, accept) -> {
            selections.incrementAndGet();
            throw new AssertionError("Dynmap selection must not run");
        });
        module.onLoad(null);

        var result = module.planProviderProbe(
            ProviderCapabilities.CITIZENS_API_V2, plugin()).prepare().verify();

        assertFalse(result.usable());
        assertTrue(result.reason().contains("Map does not consume"));
        assertTrue(selections.get() == 0);
    }

    private static Plugin plugin() {
        return (Plugin) Proxy.newProxyInstance(
            MapModuleProviderProbeTest.class.getClassLoader(), new Class<?>[] { Plugin.class },
            (proxy, method, args) -> method.getReturnType() == boolean.class ? true : null);
    }
}
