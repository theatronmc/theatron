package com.apeyron.theatron.api;

import java.util.Objects;

public record Capability<T>(String id, Class<T> type) {
    public Capability {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(type, "type");
        if (!id.matches("[a-z0-9][a-z0-9:.-]*")) throw new IllegalArgumentException("Invalid capability id: " + id);
    }
}
