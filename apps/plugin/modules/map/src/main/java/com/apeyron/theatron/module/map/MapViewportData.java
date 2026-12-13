package com.apeyron.theatron.module.map;

import java.util.List;

/** One complete provider-selected viewport snapshot. */
public record MapViewportData(
    MapManifestData manifest,
    int level,
    List<MapTileData> tiles
) {}
