package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import java.util.List;
import java.util.Set;

/** Optional, immutable cached map observations. Reading this never performs provider I/O. */
public interface WorldMapCatalog {
    Capability<WorldMapCatalog> CAPABILITY = new Capability<>("world.map-catalog", WorldMapCatalog.class);
    Snapshot snapshot();

    record View(String worldKey, boolean available, boolean covered, String renderJob, Set<String> renderCapabilities) {
        public View { renderCapabilities = Set.copyOf(renderCapabilities); }
    }
    record Snapshot(List<View> worlds, String renderingPolicy, Set<String> renderingPolicyCapabilities) {
        public Snapshot { worlds = List.copyOf(worlds); renderingPolicyCapabilities = Set.copyOf(renderingPolicyCapabilities); }
        public static Snapshot unavailable() { return new Snapshot(List.of(), "UNKNOWN", Set.of()); }
    }
}
