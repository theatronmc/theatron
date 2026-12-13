package com.apeyron.theatron.api;

/** Shared, heap-bounded viewport transport contract. */
public final class MapViewportTransportLimits {
    /** Engine WebSocket frame ceiling. */
    public static final int MAX_FRAME_BYTES = 256 * 1024;
    /** One complete encoded viewport response, including its JSON envelopes. */
    public static final int MAX_BATCH_BYTES = 2 * 1024 * 1024;
    /** One queued response per active viewport consumer. */
    public static final int MAX_QUEUED_BATCHES = 16;
    /** 32 MiB of terrain strings at most; retained batches share these immutable strings. */
    public static final long MAX_QUEUED_TERRAIN_BYTES =
        (long) MAX_BATCH_BYTES * MAX_QUEUED_BATCHES;
    /** Leaves 297,152 bytes (about 290 KiB) for the JSON envelopes in one batch. */
    public static final int MAX_PROVIDER_TERRAIN_BYTES = 1_800_000;

    private MapViewportTransportLimits() {}
}
