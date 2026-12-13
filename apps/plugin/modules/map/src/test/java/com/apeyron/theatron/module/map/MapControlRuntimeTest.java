package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.google.gson.JsonObject;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

final class MapControlRuntimeTest {
    @Test
    void schedulesWorldControlAndReturnsProviderNeutralResult() {
        StubProvider provider = new StubProvider();
        QueuedMainThread main = new QueuedMainThread();
        List<JsonObject> results = new ArrayList<>();
        MapControlRuntime runtime = new MapControlRuntime(
            provider, main, (type, payload) -> results.add(payload), () -> {});
        JsonObject payload = new JsonObject();
        payload.addProperty("intentId", "intent-1");
        payload.addProperty("worldKey", "world_nether");

        runtime.fullResume(payload);
        assertEquals(List.of(), provider.calls);
        main.runAll();

        assertEquals(List.of("resume:world_nether"), provider.calls);
        assertFalse(results.getFirst().get("ok").getAsBoolean());
        assertEquals("PROVIDER_REJECTED", results.getFirst().get("error").getAsString());
    }

    @Test
    void refusesBeforeCallingProviderWhenCapabilityIsUnavailable() {
        StubProvider provider = new StubProvider();
        provider.capable = false;
        QueuedMainThread main = new QueuedMainThread();
        List<JsonObject> results = new ArrayList<>();
        MapControlRuntime runtime = new MapControlRuntime(
            provider, main, (type, payload) -> results.add(payload), () -> {});
        JsonObject payload = new JsonObject();
        payload.addProperty("intentId", "intent-2");
        payload.addProperty("worldKey", "world");

        runtime.fullResume(payload);
        main.runAll();

        assertEquals(List.of(), provider.calls);
        assertEquals("CAPABILITY_UNAVAILABLE", results.getFirst().get("error").getAsString());
    }

    @Test
    void distinguishesAnUnavailableWorldBeforeCallingTheProvider() {
        StubProvider provider = new StubProvider();
        provider.worldAvailable = false;
        QueuedMainThread main = new QueuedMainThread();
        List<JsonObject> results = new ArrayList<>();
        MapControlRuntime runtime = new MapControlRuntime(
            provider, main, (type, payload) -> results.add(payload), () -> {});
        JsonObject payload = new JsonObject();
        payload.addProperty("intentId", "intent-3");
        payload.addProperty("worldKey", "missing");

        runtime.fullResume(payload);
        main.runAll();

        assertEquals(List.of(), provider.calls);
        assertEquals("WORLD_UNAVAILABLE", results.getFirst().get("error").getAsString());
    }

    @Test
    void executesEverySupportedControlThroughTheMainThreadPort() {
        StubProvider provider = new StubProvider();
        provider.success = true;
        QueuedMainThread main = new QueuedMainThread();
        List<JsonObject> results = new ArrayList<>();
        MapControlRuntime runtime = new MapControlRuntime(
            provider, main, (type, payload) -> results.add(payload), () -> {});

        runtime.fullStart(payload("start", "world"));
        runtime.fullResume(payload("resume", "world"));
        runtime.cancel(payload("cancel", "world"));
        runtime.pause(payload("pause", null));
        runtime.resume(payload("global-resume", null));
        assertEquals(List.of(), provider.calls);
        main.runAll();

        assertEquals(
            List.of("start:world", "resume:world", "cancel:world", "pause:true", "pause:false"),
            provider.calls
        );
        assertEquals(5, results.size());
        results.forEach(result -> assertEquals(true, result.get("ok").getAsBoolean()));
    }

    private static JsonObject payload(String intentId, String worldKey) {
        JsonObject payload = new JsonObject();
        payload.addProperty("intentId", intentId);
        if (worldKey != null) payload.addProperty("worldKey", worldKey);
        return payload;
    }

    private static final class QueuedMainThread implements MainThread {
        private final List<Runnable> tasks = new ArrayList<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long ticks, Runnable task) { tasks.add(task); return () -> {}; }
        @Override public Registration repeating(long delay, long period, Runnable task) { return () -> {}; }
        void runAll() { List.copyOf(tasks).forEach(Runnable::run); tasks.clear(); }
    }

    private static final class StubProvider implements MapProvider {
        private final List<String> calls = new ArrayList<>();
        private boolean capable = true;
        private boolean worldAvailable = true;
        private boolean success;
        @Override public boolean isAvailable() { return true; }
        @Override public String describe() { return "stub"; }
        @Override public List<String> mappedWorlds() { return List.of(); }
        @Override public MapManifestData manifest(String world) { return null; }
        @Override public boolean worldAvailable(String world) { return worldAvailable; }
        @Override public List<RenderCapability> renderCapabilities(String world) {
            return capable
                ? List.of(
                    RenderCapability.FULL_RENDER_START,
                    RenderCapability.FULL_RENDER_RESUME,
                    RenderCapability.WORLD_RENDER_CANCEL
                )
                : List.of();
        }
        @Override public List<RenderingPolicyCapability> renderingPolicyCapabilities() {
            return capable
                ? List.of(
                    RenderingPolicyCapability.RENDERING_PAUSE,
                    RenderingPolicyCapability.RENDERING_RESUME
                )
                : List.of();
        }
        @Override public Path tilesDir(String world) { return null; }
        @Override public MapTileData readTile(String world, Path file) { return null; }
        @Override public void triggerRender(String world, int a, int b, int c, int d, int e, int f) {}
        @Override public boolean startFullRender(String world, boolean resume) {
            calls.add((resume ? "resume:" : "start:") + world);
            return success;
        }
        @Override public boolean cancelRender(String world) {
            calls.add("cancel:" + world);
            return success;
        }
        @Override public boolean setRenderingPaused(boolean paused) {
            calls.add("pause:" + paused);
            return success;
        }
    }
}
