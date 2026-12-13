package com.apeyron.theatron.plugin.runtime;

import java.util.Arrays;

public record RuntimeDeployment(
    String deploymentId,
    String deliveryId,
    String acquiredDeploymentId,
    String runtimeSnapshotHash,
    RuntimeDeploymentStatus status,
    byte[] envelope
) {
    public RuntimeDeployment {
        if (isBlank(deploymentId)) throw new IllegalArgumentException("deploymentId is required");
        if (isBlank(deliveryId)) throw new IllegalArgumentException("deliveryId is required");
        if (isBlank(acquiredDeploymentId)) throw new IllegalArgumentException("acquiredDeploymentId is required");
        if (isBlank(runtimeSnapshotHash)) throw new IllegalArgumentException("runtimeSnapshotHash is required");
        if (status == null) throw new IllegalArgumentException("status is required");
        if (envelope == null || envelope.length == 0) throw new IllegalArgumentException("envelope is required");
        envelope = Arrays.copyOf(envelope, envelope.length);
    }

    @Override
    public byte[] envelope() {
        return Arrays.copyOf(envelope, envelope.length);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
