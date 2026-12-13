package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

final class MapCatalogTest {
    @Test void exposesOnlyProviderObservationsAndRetainsUnknownStates() {
        var catalog = new MapCatalog();
        var provider = new StubProvider(List.of("world", "archive"), Set.of());
        catalog.observeProvider(provider);
        var snapshot = catalog.snapshot(provider);
        assertEquals(List.of("archive", "world"), snapshot.worlds().stream().map(view -> view.worldKey()).toList());
        assertTrue(snapshot.worlds().get(0).available());
        assertEquals("UNKNOWN", snapshot.worlds().get(0).renderJob());
        assertThrows(UnsupportedOperationException.class, () -> snapshot.worlds().clear());
        catalog.observedTile("world");
        assertTrue(catalog.snapshot(provider).worlds().get(1).covered());
        assertFalse(snapshot.worlds().get(1).covered());
    }
    @Test void unavailableProviderCannotInventWorldIdentities() {
        assertTrue(new MapCatalog().snapshot(new UnavailableMapProvider()).worlds().isEmpty());
    }
    @Test void queriesFreshWorldViewsBeforeAnyTileDirectoryExists() {
        var catalog = new MapCatalog();
        catalog.knownWorld("fresh");
        var provider = new StubProvider(List.of(), Set.of());
        catalog.observeProvider(provider);
        var snapshot = catalog.snapshot(provider);
        assertEquals("fresh", snapshot.worlds().getFirst().worldKey());
        assertTrue(snapshot.worlds().getFirst().available());
        assertFalse(snapshot.worlds().getFirst().covered());
    }
    @Test void findsTheTilesAWorldGainsAfterItWasObserved() {
        var catalog = new MapCatalog();
        var rendered = new HashSet<String>();
        var provider = new StubProvider(List.of("world"), rendered);
        catalog.observeProvider(provider);
        assertFalse(catalog.observeUncovered(provider));
        rendered.add("world");
        assertTrue(catalog.observeUncovered(provider));
        assertTrue(catalog.snapshot(provider).worlds().getFirst().covered());
        assertFalse(catalog.observeUncovered(provider));
    }
    private record StubProvider(List<String> mappedWorlds, Set<String> rendered) implements MapProvider {
        @Override public boolean isAvailable() { return true; }
        @Override public boolean hasMapView(String world) { return world.equals("fresh") || mappedWorlds.contains(world); }
        @Override public boolean hasRenderedTiles(String world) { return rendered.contains(world); }
        @Override public String describe() { return "stub"; }
        @Override public List<String> mappedWorlds() { return mappedWorlds; }
        @Override public MapManifestData manifest(String world) {
            return mappedWorlds.contains(world)
                ? new MapManifestData(world, 128, 128, "png", List.of(0), 0, 0, 127, 127)
                : null;
        }
        @Override public Path tilesDir(String world) { return null; }
        @Override public MapTileData readTile(String world, Path file) { return null; }
        @Override public void triggerRender(String world, int minX, int minY, int minZ, int maxX, int maxY, int maxZ) {}
    }
}
