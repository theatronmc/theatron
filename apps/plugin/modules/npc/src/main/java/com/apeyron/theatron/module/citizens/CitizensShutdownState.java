package com.apeyron.theatron.module.citizens;

import java.util.function.BooleanSupplier;

/** One-shot provider availability decision for shutdown paths. */
final class CitizensShutdownState {
    enum Decision { ACTIVE_PROVIDER, PROVIDER_UNAVAILABLE, ALREADY_CLOSED }

    private final BooleanSupplier providerAvailable;
    private boolean closed;

    CitizensShutdownState(BooleanSupplier providerAvailable) {
        this.providerAvailable = providerAvailable;
    }

    synchronized boolean closed() { return closed; }

    synchronized Decision begin() {
        if (closed) return Decision.ALREADY_CLOSED;
        closed = true;
        return providerAvailable.getAsBoolean()
            ? Decision.ACTIVE_PROVIDER
            : Decision.PROVIDER_UNAVAILABLE;
    }
}
