package com.apeyron.theatron.plugin.runtime;

public final class InstallationEnrollmentRejectedException extends IllegalStateException {
    private final boolean retryable;
    private final long retryAfterMillis;

    public InstallationEnrollmentRejectedException(String message, boolean retryable) {
        this(message, retryable, 1_000L);
    }

    public InstallationEnrollmentRejectedException(
        String message,
        boolean retryable,
        long retryAfterMillis
    ) {
        super(message);
        this.retryable = retryable;
        this.retryAfterMillis = Math.max(1_000L, retryAfterMillis);
    }

    public boolean retryable() {
        return retryable;
    }

    public long retryAfterMillis() {
        return retryAfterMillis;
    }
}
