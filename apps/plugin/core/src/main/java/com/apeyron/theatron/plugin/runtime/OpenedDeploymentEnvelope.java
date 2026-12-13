package com.apeyron.theatron.plugin.runtime;

import java.util.Arrays;

public record OpenedDeploymentEnvelope(
    VerifiedDeploymentEnvelope verified,
    byte[] plaintext
) {
    public OpenedDeploymentEnvelope {
        if (verified == null) throw new IllegalArgumentException("verified envelope is required");
        if (plaintext == null) throw new IllegalArgumentException("plaintext is required");
        plaintext = Arrays.copyOf(plaintext, plaintext.length);
    }

    @Override
    public byte[] plaintext() {
        return Arrays.copyOf(plaintext, plaintext.length);
    }
}
