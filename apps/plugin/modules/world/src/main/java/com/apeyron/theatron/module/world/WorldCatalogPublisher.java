package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldMapCatalog;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeSet;
import java.util.function.BiConsumer;

/** Main-thread world identity authority. Optional map metadata cannot hide loaded worlds. */
final class WorldCatalogPublisher implements AutoCloseable {
    private record WorldState(boolean loaded, double spawnX, double spawnZ) {}
    private final Map<String, WorldState> worlds = new LinkedHashMap<>();
    private final BiConsumer<String, JsonObject> outbound;
    private WorldMapCatalog maps;
    private JsonObject last;
    private boolean closed;
    WorldCatalogPublisher(BiConsumer<String, JsonObject> outbound) { this.outbound = outbound; }
    void loaded(String key, double x, double z) { worlds.put(key, new WorldState(true, x, z)); }
    void unloaded(String key) {
        worlds.computeIfPresent(key, (ignored, previous) -> new WorldState(false, previous.spawnX(), previous.spawnZ()));
    }
    void maps(WorldMapCatalog maps) { this.maps = maps; last = null; }
    void resync() { last = null; publish(); }
    void publish() {
        if (closed) return;
        var snapshot = maps == null ? WorldMapCatalog.Snapshot.unavailable() : maps.snapshot();
        Map<String, WorldMapCatalog.View> views = new LinkedHashMap<>();
        snapshot.worlds().forEach(view -> views.put(view.worldKey(), view));
        var keys = new TreeSet<>(worlds.keySet()); keys.addAll(views.keySet());
        var entries = new JsonArray();
        for (String key : keys) {
            var state = worlds.get(key); var view = views.get(key);
            boolean loaded = state != null && state.loaded();
            boolean available = view != null && view.available();
            boolean covered = view != null && view.covered();
            var row = new JsonObject();
            row.addProperty("worldKey", key); row.addProperty("displayName", key);
            row.addProperty("lifecycle", loaded ? "LOADED" : "UNLOADED");
            row.addProperty("mapAvailability", available ? (loaded ? "LIVE" : "CACHED") : (covered ? "CACHED" : "UNAVAILABLE"));
            row.addProperty("tileCoverage", covered ? "PARTIAL" : "EMPTY");
            row.addProperty("renderJob", view == null ? "UNKNOWN" : view.renderJob());
            var capabilities = new JsonArray();
            if (loaded && view != null) view.renderCapabilities().stream().sorted().forEach(capabilities::add);
            row.add("renderCapabilities", capabilities);
            if (state != null) { row.addProperty("spawnX", state.spawnX()); row.addProperty("spawnZ", state.spawnZ()); }
            entries.add(row);
        }
        var result = new JsonObject(); result.add("worlds", entries);
        result.addProperty("renderingPolicy", snapshot.renderingPolicy());
        var capabilities = new JsonArray(); snapshot.renderingPolicyCapabilities().stream().sorted().forEach(capabilities::add);
        result.add("renderingPolicyCapabilities", capabilities);
        if (result.equals(last)) return;
        last = result.deepCopy(); outbound.accept("world.catalog", result);
    }
    @Override public void close() { closed = true; maps = null; worlds.clear(); last = null; }
}
