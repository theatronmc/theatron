package com.apeyron.theatron.api.runtime;

/** Module-owned extension resource identity, independent of display labels. */
public record RuntimeResourceReference(String kind, String key) {
    public RuntimeResourceReference {
        if (kind == null || kind.length() > 128 || !kind.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
            throw new IllegalArgumentException("Invalid extension resource kind");
        if (key == null || !key.matches("[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,511}"))
            throw new IllegalArgumentException("Invalid extension resource key");
    }
}
