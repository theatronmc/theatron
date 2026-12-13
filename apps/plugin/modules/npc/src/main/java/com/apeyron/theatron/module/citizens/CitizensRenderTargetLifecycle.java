package com.apeyron.theatron.module.citizens;

import java.util.Objects;
import java.util.function.Consumer;

/** Provider-neutral relay for committed render-target lifecycle transitions. */
final class CitizensRenderTargetLifecycle {
    private final Consumer<String> invalidator;

    CitizensRenderTargetLifecycle(Consumer<String> invalidator) {
        this.invalidator = Objects.requireNonNull(invalidator, "invalidator");
    }

    void onSpawnCommitted(String placementKey) {
        if (placementKey != null) invalidator.accept(placementKey);
    }

    void onDespawnCommitted(String placementKey) {
        if (placementKey != null) invalidator.accept(placementKey);
    }
}
