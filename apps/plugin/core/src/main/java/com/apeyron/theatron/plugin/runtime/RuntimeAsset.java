package com.apeyron.theatron.plugin.runtime;

import java.time.Instant;
import java.util.Arrays;
import java.util.Optional;

public record RuntimeAsset(
    String assetHash,
    long sizeBytes,
    byte[] envelope,
    Optional<Instant> verifiedAt
) {
    public RuntimeAsset {
        if (assetHash == null || assetHash.isBlank()) throw new IllegalArgumentException("assetHash is required");
        if (sizeBytes < 0) throw new IllegalArgumentException("sizeBytes must be non-negative");
        if (envelope == null || envelope.length == 0) throw new IllegalArgumentException("envelope is required");
        envelope = Arrays.copyOf(envelope, envelope.length);
        verifiedAt = verifiedAt == null ? Optional.empty() : verifiedAt;
    }

    @Override
    public byte[] envelope() {
        return Arrays.copyOf(envelope, envelope.length);
    }
}
