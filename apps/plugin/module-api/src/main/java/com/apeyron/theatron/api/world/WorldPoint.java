package com.apeyron.theatron.api.world;

import com.google.gson.JsonObject;

public record WorldPoint(
    String key,
    String kind,
    String label,
    String world,
    int x,
    int z,
    Integer y,
    JsonObject config
) {
    public WorldPoint {
        if (key == null || key.isBlank()) throw new IllegalArgumentException("world point key is required");
        if (kind == null || kind.isBlank()) throw new IllegalArgumentException("world point kind is required");
        label = label == null || label.isBlank() ? key : label;
        config = config == null ? new JsonObject() : config.deepCopy();
    }

    @Override
    public JsonObject config() {
        return config.deepCopy();
    }
}
