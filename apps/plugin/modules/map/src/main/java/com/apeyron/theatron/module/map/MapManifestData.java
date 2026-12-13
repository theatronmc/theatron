package com.apeyron.theatron.module.map;

import java.util.List;

/**
 * The parameters of a world's top-down map, in Theatron's own words — everything the engine and
 * web need to lay out a tile pyramid, and nothing about any one tile or any provider (ADR-0028).
 *
 * <p>The plugin's {@link MapProvider} adapter computes this from whatever the live-map provider
 * reports (Dynmap's config, its perspective scale, the tiles on disk). Nothing here names Dynmap:
 * swap the provider and this shape is unchanged, which is the whole point of the decoupling.
 *
 * @param world         Bukkit world these tiles render.
 * @param tileSizePx    pixel side of every tile image (square).
 * @param blocksPerTile world blocks a native (level 0) tile spans per side.
 * @param imageFormat   encoding of every tile's bytes, e.g. {@code "jpg"}.
 * @param levels        zoom-out levels present, ascending, {@code 0} = native.
 * @param worldMinX     world AABB the map covers, in blocks (the web's pan/zoom extent).
 */
public record MapManifestData(
    String world,
    int tileSizePx,
    int blocksPerTile,
    String imageFormat,
    List<Integer> levels,
    int worldMinX,
    int worldMinZ,
    int worldMaxX,
    int worldMaxZ
) {}
