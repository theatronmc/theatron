package com.apeyron.theatron.api.gesture;

/** A gesture request's lifecycle handle. Closing any terminal handle is harmless. */
public interface GestureHandle extends AutoCloseable {
    Status status();

    default boolean terminal() {
        return status() != Status.ACTIVE;
    }

    @Override
    void close();

    enum Status {
        ACTIVE,
        COMPLETED,
        REFUSED
    }
}
