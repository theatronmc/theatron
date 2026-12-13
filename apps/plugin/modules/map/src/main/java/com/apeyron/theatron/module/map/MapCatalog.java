package com.apeyron.theatron.module.map;

import com.apeyron.theatron.api.world.WorldMapCatalog;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.stream.Collectors;

/** Provider-only observations, collected on the map worker; World owns Bukkit lifecycle. */
final class MapCatalog {
    private final Set<String> knownWorlds = new java.util.concurrent.ConcurrentSkipListSet<>();
    void knownWorld(String world) { knownWorlds.add(world); }
    private Set<String> providerWorlds = Set.of();
    private final Set<String> coveredWorlds = new LinkedHashSet<>();
    void observeProvider(MapProvider provider) {
        providerWorlds = new LinkedHashSet<>(provider.mappedWorlds());
        coveredWorlds.clear();
        for (String world : providerWorlds) if (provider.hasRenderedTiles(world)) coveredWorlds.add(world);
    }
    void observedTile(String world) { coveredWorlds.add(world); }
    /** Looks again at the mapped worlds with no tiles yet; true when one now has some. */
    boolean observeUncovered(MapProvider provider) {
        boolean found = false;
        for (String world : providerWorlds) {
            if (!coveredWorlds.contains(world) && provider.hasRenderedTiles(world)) found |= coveredWorlds.add(world);
        }
        return found;
    }
    WorldMapCatalog.Snapshot snapshot(MapProvider provider) {
        var observed = new java.util.TreeSet<>(knownWorlds); observed.addAll(providerWorlds);
        var worlds = observed.stream().map(world -> {
            boolean available = provider.hasMapView(world);
            var job = provider.isAvailable() && available ? provider.renderJobState(world) : MapProvider.RenderJobState.UNKNOWN;
            var capabilities = provider.renderCapabilities(world).stream().filter(capability -> switch (job) {
                case RUNNING -> capability == MapProvider.RenderCapability.WORLD_RENDER_CANCEL;
                case IDLE -> capability != MapProvider.RenderCapability.WORLD_RENDER_CANCEL;
                default -> false;
            }).map(Enum::name).collect(Collectors.toSet());
            return new WorldMapCatalog.View(world, available, coveredWorlds.contains(world), job.name(), capabilities);
        }).toList();
        return new WorldMapCatalog.Snapshot(worlds,
            provider.isAvailable() ? provider.renderingPolicyState().name() : "UNKNOWN",
            provider.renderingPolicyCapabilities().stream().map(Enum::name).collect(Collectors.toSet()));
    }
}
