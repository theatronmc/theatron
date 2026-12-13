package com.apeyron.theatron.module.map;

/** Provider-reported world-space bounds for one changed terrain tile, with no tile bytes. */
public record MapTileChangeData(
    String world, int worldMinX, int worldMinZ, int worldMaxX, int worldMaxZ
) {}
