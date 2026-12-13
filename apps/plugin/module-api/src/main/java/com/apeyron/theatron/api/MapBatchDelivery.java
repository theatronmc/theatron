package com.apeyron.theatron.api;

/**
 * Narrow outcome seam for one queued, atomic map response.
 *
 * <p>{@link #accepted()} means the transport owns the batch. {@link #discarded()} means it can
 * no longer complete atomically: a newer replacement, queue eviction, disconnection, or an
 * incomplete WebSocket write removed it. Modules can retain the already-encoded response and retry
 * without touching their provider again.
 *
 * <p>Implementations run outside transport locks and must stay narrow and non-blocking: schedule
 * follow-up work rather than performing provider or world I/O in a lifecycle callback.
 */
public interface MapBatchDelivery {
    void accepted();
    void discarded();
    /** Every frame completed its WebSocket write; producers may now release retained bytes. */
    default void sent() {}
    /** The transport never accepted this batch. Reason text is deliberately short/diagnostic. */
    default void rejected(String reason) {}

    static MapBatchDelivery noop() {
        return new MapBatchDelivery() {
            @Override public void accepted() {}
            @Override public void discarded() {}
        };
    }
}
