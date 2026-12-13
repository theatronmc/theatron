package com.apeyron.theatron.api.provider;

/** Result of one adapter-owned, bounded and state-preserving provider API probe. */
public record ProviderProbeResult(boolean usable, String reason) {
    public ProviderProbeResult {
        if (usable && reason != null) {
            throw new IllegalArgumentException("A passing provider probe cannot carry a failure reason");
        }
        if (!usable && (reason == null || reason.isBlank())) {
            throw new IllegalArgumentException("A failed provider probe requires a reason");
        }
        if (reason != null && reason.length() > 500) reason = reason.substring(0, 500);
    }

    public static ProviderProbeResult passed() {
        return new ProviderProbeResult(true, null);
    }

    public static ProviderProbeResult failed(String reason) {
        return new ProviderProbeResult(false, reason);
    }
}
