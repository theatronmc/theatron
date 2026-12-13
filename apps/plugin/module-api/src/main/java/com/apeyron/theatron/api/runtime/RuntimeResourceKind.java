package com.apeyron.theatron.api.runtime;

public record RuntimeResourceKind(String kind, int schemaVersion) {
    public RuntimeResourceKind {
        if (kind == null || kind.isBlank()) throw new IllegalArgumentException("runtime resource kind is required");
        if (schemaVersion < 1) throw new IllegalArgumentException("runtime resource schema version must be positive");
    }
}
