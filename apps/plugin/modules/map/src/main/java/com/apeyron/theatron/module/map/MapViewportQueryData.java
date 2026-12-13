package com.apeyron.theatron.module.map;

/** Provider-neutral bounded terrain window requested by the Engine. */
public record MapViewportQueryData(
    String world,
    double worldMinX,
    double worldMinZ,
    double worldMaxX,
    double worldMaxZ,
    int viewportWidthPx,
    int viewportHeightPx
) {}
