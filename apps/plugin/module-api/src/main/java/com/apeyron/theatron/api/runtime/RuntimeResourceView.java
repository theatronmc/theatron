package com.apeyron.theatron.api.runtime;

import com.google.gson.JsonObject;

import java.util.List;

public record RuntimeResourceView(
    String key,
    String kind,
    int schemaVersion,
    JsonObject body,
    List<String> requiredCapabilities,
    List<String> assetHashes
) {
    public RuntimeResourceView {
        if (key == null || key.isBlank()) throw new IllegalArgumentException("runtime resource key is required");
        if (kind == null || kind.isBlank()) throw new IllegalArgumentException("runtime resource kind is required");
        if (schemaVersion < 1) throw new IllegalArgumentException("runtime resource schema version must be positive");
        body = body == null ? new JsonObject() : body.deepCopy();
        requiredCapabilities = List.copyOf(requiredCapabilities == null ? List.of() : requiredCapabilities);
        assetHashes = List.copyOf(assetHashes == null ? List.of() : assetHashes);
    }

    @Override
    public JsonObject body() {
        return body.deepCopy();
    }
}
