package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import org.dynmap.DynmapCommonAPI;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.bukkit.plugin.Plugin;
import io.papermc.paper.plugin.configuration.PluginMeta;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Handler;
import java.util.logging.LogRecord;
import java.util.logging.Logger;

final class DynmapProviderProbeTest {
    @Test
    void unreadableConfigurationIsPreparedOffMainWithoutBlockingPlanCreation(@TempDir Path data)
        throws Exception {
        Thread caller = Thread.currentThread();
        AtomicReference<Thread> configThread = new AtomicReference<>();
        Logger logger = Logger.getLogger("dynmap-probe-" + System.nanoTime());
        logger.setUseParentHandlers(false);
        logger.addHandler(new Handler() {
            @Override public void publish(LogRecord record) { configThread.set(Thread.currentThread()); }
            @Override public void flush() {}
            @Override public void close() {}
        });

        AtomicReference<MapProvider> selected = new AtomicReference<>();
        var plan = DynmapProviderProbe.plan(plugin(data), logger, selected::set);
        assertTrue(plan.requiresAsyncPreparation());
        assertTrue(configThread.get() == null);
        com.apeyron.theatron.api.provider.ProviderProbePlan.PreparedProbe prepared;
        try (var executor = Executors.newSingleThreadExecutor()) {
            prepared = executor.submit(plan::prepare).get(
                1, java.util.concurrent.TimeUnit.SECONDS);
        }
        var result = prepared.verify();

        assertFalse(result.usable());
        assertTrue(result.reason().contains("configuration"));
        assertTrue(selected.get() == null);
        assertTrue(configThread.get() != null && configThread.get() != caller);
    }

    @Test
    void probeReadsTheApiConfiguredWorldAndSelectedMapWithoutMutatingDynmap() {
        List<String> calls = new ArrayList<>();
        DynmapCommonAPI api = api(calls, null);

        var result = DynmapProviderProbe.probe(
            api, new FakeManager(new FakeWorld(List.of(new FakeMap("flat")))),
            List.of("world"), "flat");

        assertTrue(result.usable());
        assertTrue(calls.contains("getDynmapCoreVersion"));
        assertTrue(calls.contains("getPauseFullRadiusRenders"));
        assertTrue(calls.contains("getPauseUpdateRenders"));
        assertFalse(calls.stream().anyMatch(name -> name.startsWith("set") || name.startsWith("trigger")));
    }

    @Test
    void probeRejectsWhenNoLoadedWorldHasTheConfiguredMap() {
        var result = DynmapProviderProbe.probe(
            api(new ArrayList<>(), null), new FakeManager(null), List.of("world"), "flat");

        assertFalse(result.usable());
        assertTrue(result.reason().contains("configured world"));
    }

    @Test
    void probeRejectsWhenTheConfiguredWorldHasNoReadableMapInterface() {
        var result = DynmapProviderProbe.probe(
            api(new ArrayList<>(), null), new MissingMapsManager(), List.of("world"), "flat");

        assertFalse(result.usable());
        assertTrue(result.reason().contains("NoSuchFieldException"));
    }

    @Test
    void linkageFailureBecomesBoundedIncompatibility() {
        var result = DynmapProviderProbe.probe(
            api(new ArrayList<>(), new NoSuchMethodError("changed upstream API")),
            new FakeManager(new FakeWorld(List.of(new FakeMap("flat")))),
            List.of("world"), "flat");

        assertFalse(result.usable());
        assertTrue(result.reason().contains("NoSuchMethodError"));
        assertTrue(result.reason().length() <= 500);
    }

    private static DynmapCommonAPI api(List<String> calls, Error failure) {
        return (DynmapCommonAPI) Proxy.newProxyInstance(
            DynmapProviderProbeTest.class.getClassLoader(),
            new Class<?>[] { DynmapCommonAPI.class },
            (proxy, method, args) -> {
                calls.add(method.getName());
                if (failure != null && method.getName().equals("getDynmapCoreVersion")) throw failure;
                if (method.getName().equals("getDynmapCoreVersion")) return "3.7-beta-6";
                if (method.getReturnType() == boolean.class) return false;
                if (method.getReturnType() == int.class) return 0;
                return null;
            });
    }

    private static Plugin plugin(Path data) {
        PluginMeta meta = (PluginMeta) Proxy.newProxyInstance(
            DynmapProviderProbeTest.class.getClassLoader(), new Class<?>[] { PluginMeta.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getName" -> "dynmap";
                case "getVersion" -> "3.7";
                case "getProvidedPlugins" -> List.of();
                default -> method.getReturnType() == boolean.class ? false : null;
            });
        return (Plugin) Proxy.newProxyInstance(
            DynmapProviderProbeTest.class.getClassLoader(),
            new Class<?>[] { Plugin.class, DynmapCommonAPI.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getDataFolder" -> data.toFile();
                case "getPluginMeta" -> meta;
                case "isEnabled" -> true;
                case "getDynmapCoreVersion" -> "3.7";
                default -> method.getReturnType() == boolean.class ? false
                    : method.getReturnType() == int.class ? 0 : null;
            });
    }

    public static final class FakeManager {
        private final Object world;
        FakeManager(Object world) { this.world = world; }
        public Object getWorld(String name) { return "world".equals(name) ? world : null; }
    }

    public static final class MissingMapsManager {
        public Object getWorld(String name) { return new Object(); }
    }

    public static final class FakeWorld {
        public final List<FakeMap> maps;
        FakeWorld(List<FakeMap> maps) { this.maps = maps; }
    }

    public record FakeMap(String prefix) {
        public String getPrefix() { return prefix; }
    }
}
