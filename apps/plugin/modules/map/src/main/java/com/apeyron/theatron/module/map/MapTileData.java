package com.apeyron.theatron.module.map;

/**
 * One normalised terrain tile, self-describing in WORLD coordinates (ADR-0028).
 *
 * <p>{@code level/tx/ty} is the tile's IDENTITY — the addressing the provider uses and the key the
 * engine stores it under. It is opaque downstream: the engine and web never derive a world
 * coordinate from it, because the {@code tx/ty ↔ world} transform is a provider detail that lives
 * only in {@link DynmapMapProvider}. Where the tile is DRAWN is the {@code worldMinX..worldMaxZ}
 * rectangle, which the adapter computed.
 *
 * @param rev         changes whenever the tile's pixels change (here, the file's last-modified
 *                    time in ms) — the web cache-busts on it.
 * @param base64Bytes the tile image, base64-encoded, without a {@code data:} prefix.
 */
public record MapTileData(
    String world,
    int level,
    int tx,
    int ty,
    int worldMinX,
    int worldMinZ,
    int worldMaxX,
    int worldMaxZ,
    long rev,
    String base64Bytes
) {}
