package com.apeyron.theatron.api;

import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;

public interface CapabilityRegistry {
    <T> Registration provide(Capability<T> capability, T implementation);
    <T> Optional<T> find(Capability<T> capability);
    default <T> T require(Capability<T> capability) {
        return find(capability).orElseThrow(() -> new IllegalStateException("Capability unavailable: " + capability.id()));
    }
    default <T> Registration whenAvailable(Capability<T> capability, Consumer<T> listener) {
        return watch(capability, listener, () -> {});
    }
    <T> Registration watch(Capability<T> capability, Consumer<T> available, Runnable unavailable);
    Set<String> availableIds();
}
