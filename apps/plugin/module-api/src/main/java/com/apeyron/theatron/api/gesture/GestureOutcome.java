package com.apeyron.theatron.api.gesture;

import java.util.Objects;

/** Typed result of asking a {@link GestureProvider} to play a gesture. */
public record GestureOutcome(Status status, GestureHandle handle, String detail) {
    public GestureOutcome {
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(handle, "handle");
        detail = detail == null ? "" : detail;
    }

    public enum Status {
        STARTED,
        QUEUED,
        REFUSED_LOWER_PRIORITY,
        REFUSED_CAPACITY,
        REFUSED_INVALID_REQUEST,
        REFUSED_RENDERER_UNAVAILABLE,
        /** The requested id is not a clip of the active compiled clip set. */
        REFUSED_UNKNOWN_GESTURE
    }
}
