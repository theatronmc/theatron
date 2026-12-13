package com.apeyron.theatron.module.map;

import com.apeyron.theatron.api.MainThread;
import com.google.gson.JsonObject;
import java.util.function.BiConsumer;

/** Executes typed map controls on the main thread and reports only bounded provider-neutral results. */
final class MapControlRuntime {
    private final MapProvider provider;
    private final MainThread mainThread;
    private final BiConsumer<String, JsonObject> outbound;
    private final Runnable refresh;

    MapControlRuntime(
        MapProvider provider,
        MainThread mainThread,
        BiConsumer<String, JsonObject> outbound,
        Runnable refresh
    ) {
        this.provider = provider;
        this.mainThread = mainThread;
        this.outbound = outbound;
        this.refresh = refresh;
    }

    void fullStart(JsonObject payload) { worldAction(payload, MapProvider.RenderCapability.FULL_RENDER_START, world -> provider.startFullRender(world, false)); }
    void fullResume(JsonObject payload) { worldAction(payload, MapProvider.RenderCapability.FULL_RENDER_RESUME, world -> provider.startFullRender(world, true)); }
    void cancel(JsonObject payload) { worldAction(payload, MapProvider.RenderCapability.WORLD_RENDER_CANCEL, provider::cancelRender); }
    void pause(JsonObject payload) { policyAction(payload, true); }
    void resume(JsonObject payload) { policyAction(payload, false); }

    private void worldAction(
        JsonObject payload,
        MapProvider.RenderCapability capability,
        WorldOperation operation
    ) {
        String intentId = string(payload, "intentId");
        String worldKey = string(payload, "worldKey");
        if (intentId == null || worldKey == null) return;
        mainThread.execute(() -> {
            if (!provider.isAvailable()) {
                settle(intentId, false, "CAPABILITY_UNAVAILABLE");
            } else if (!provider.worldAvailable(worldKey)) {
                settle(intentId, false, "WORLD_UNAVAILABLE");
            } else if (!provider.renderCapabilities(worldKey).contains(capability)) {
                settle(intentId, false, "CAPABILITY_UNAVAILABLE");
            } else {
                settle(intentId, operation.run(worldKey), "PROVIDER_REJECTED");
            }
        });
    }

    private void policyAction(JsonObject payload, boolean paused) {
        String intentId = string(payload, "intentId");
        if (intentId == null) return;
        mainThread.execute(() -> {
            MapProvider.RenderingPolicyCapability capability = paused
                ? MapProvider.RenderingPolicyCapability.RENDERING_PAUSE
                : MapProvider.RenderingPolicyCapability.RENDERING_RESUME;
            if (!provider.isAvailable() || !provider.renderingPolicyCapabilities().contains(capability)) {
                settle(intentId, false, "CAPABILITY_UNAVAILABLE");
            } else {
                settle(intentId, provider.setRenderingPaused(paused), "PROVIDER_REJECTED");
            }
        });
    }

    private void settle(String intentId, boolean ok, String failure) {
        JsonObject result = new JsonObject();
        result.addProperty("intentId", intentId);
        result.addProperty("ok", ok);
        if (!ok) result.addProperty("error", failure);
        outbound.accept("map.render.result", result);
        refresh.run();
    }

    private static String string(JsonObject payload, String key) {
        return payload.has(key) && payload.get(key).isJsonPrimitive()
            ? payload.get(key).getAsString() : null;
    }

    @FunctionalInterface private interface WorldOperation { boolean run(String worldKey); }
}
