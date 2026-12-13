package com.apeyron.theatron.plugin.runtime;

public record ActivationResult(
    ActivationStatus status,
    String reasonCode,
    String message
) {
    public static ActivationResult ok(String message) {
        return new ActivationResult(ActivationStatus.ACTIVE, "deployment-active", message);
    }

    public static ActivationResult activeWarning(String reasonCode, String message) {
        return new ActivationResult(ActivationStatus.ACTIVE, reasonCode, message);
    }

    public static ActivationResult failed(String reasonCode, String message) {
        return new ActivationResult(ActivationStatus.FAILED, reasonCode, message);
    }

    public static ActivationResult deferred(String message) {
        return new ActivationResult(ActivationStatus.DEFERRED, "runtime-preparation-deferred", message);
    }

    public boolean ok() {
        return status == ActivationStatus.ACTIVE;
    }
}
