package com.apeyron.theatron.module.map;

import java.nio.file.Path;
import java.util.List;

/**
 * What the {@code map} capability resolves to when no live-map provider is installed.
 *
 * <p>The null-object, exactly like {@link com.apeyron.theatron.plugin.npc.UnavailableNpcProvider}:
 * a server with no Dynmap boots, links and serves everything else; the map is simply unavailable and
 * {@code /theatron status} says so. There is no homegrown fallback renderer — {@code MinimapRenderer}
 * was retired (ADR-0028): no provider means no terrain, the same way no Citizens means no NPCs.
 *
 * <p>Nothing here throws. The port is read-only, and reading a map that does not exist yields
 * "nothing" — not an error — so callers on cleanup and status paths never have to guard.
 */
public final class UnavailableMapProvider implements MapProvider {

    @Override
    public boolean isAvailable() {
        return false;
    }

    @Override
    public String describe() {
        return "unavailable (no map provider installed)";
    }

    @Override
    public List<String> mappedWorlds() {
        return List.of();
    }

    @Override
    public MapManifestData manifest(String world) {
        return null;
    }

    @Override
    public Path tilesDir(String world) {
        return null;
    }

    @Override
    public MapTileData readTile(String world, Path file) {
        return null;
    }

    @Override
    public void triggerRender(String world, int minX, int minY, int minZ, int maxX, int maxY, int maxZ) {
        // best-effort, and there is nothing to render into
    }
}
