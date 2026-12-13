package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.Registration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/** Kernel registry that publishes capability availability and revocation as one ordered lifecycle. */
final class CapabilityRegistryImpl implements CapabilityRegistry {
    private final Map<String, CapabilityEntry<?>> capabilities = new HashMap<>();
    private final Map<String, List<Subscription<?>>> subscriptions = new HashMap<>();

    @Override
    public synchronized <T> Registration provide(Capability<T> capability, T implementation) {
        Objects.requireNonNull(capability, "capability");
        Objects.requireNonNull(implementation, "implementation");
        if (!capability.type().isInstance(implementation)) {
            throw new IllegalArgumentException("Wrong implementation type for " + capability.id());
        }
        CapabilityEntry<T> entry = new CapabilityEntry<>(capability, implementation);
        CapabilityEntry<?> previous = capabilities.putIfAbsent(capability.id(), entry);
        if (previous != null) {
            requireCompatible(capability, previous.capability());
            throw new IllegalStateException("Capability already provided: " + capability.id());
        }
        for (Subscription<?> subscription : List.copyOf(
            subscriptions.getOrDefault(capability.id(), List.of()))) {
            subscription.publishAvailable(entry);
        }
        AtomicBoolean open = new AtomicBoolean(true);
        return () -> {
            if (!open.compareAndSet(true, false)) return;
            revoke(entry);
        };
    }

    @Override
    public synchronized <T> Optional<T> find(Capability<T> capability) {
        Objects.requireNonNull(capability, "capability");
        CapabilityEntry<?> entry = capabilities.get(capability.id());
        if (entry == null) return Optional.empty();
        requireCompatible(capability, entry.capability());
        return Optional.of(capability.type().cast(entry.implementation()));
    }

    @Override
    public synchronized <T> Registration watch(
        Capability<T> capability,
        Consumer<T> available,
        Runnable unavailable
    ) {
        Objects.requireNonNull(capability, "capability");
        Subscription<T> subscription = new Subscription<>(
            capability,
            Objects.requireNonNull(available, "available"),
            Objects.requireNonNull(unavailable, "unavailable"));
        subscriptions.computeIfAbsent(capability.id(), ignored -> new ArrayList<>()).add(subscription);
        CapabilityEntry<?> current = capabilities.get(capability.id());
        if (current != null) subscription.publishAvailable(current);
        return () -> remove(subscription);
    }

    @Override
    public synchronized Set<String> availableIds() {
        return Set.copyOf(capabilities.keySet());
    }

    synchronized void clear() {
        for (CapabilityEntry<?> entry : List.copyOf(capabilities.values())) revoke(entry);
        subscriptions.clear();
    }

    /**
     * Stops cross-module lifecycle notifications before the kernel begins global teardown.
     * Consumers are being disabled too, so an unavailable callback cannot perform useful recovery
     * and may try to schedule work after Paper has already disabled the owning plugin.
     */
    synchronized void beginShutdown() {
        subscriptions.values().stream()
            .flatMap(List::stream)
            .forEach(Subscription::close);
        subscriptions.clear();
    }

    private synchronized void revoke(CapabilityEntry<?> entry) {
        if (!capabilities.remove(entry.capability().id(), entry)) return;
        for (Subscription<?> subscription : List.copyOf(
            subscriptions.getOrDefault(entry.capability().id(), List.of()))) {
            subscription.publishUnavailable(entry);
        }
    }

    private synchronized void remove(Subscription<?> subscription) {
        if (!subscription.close()) return;
        List<Subscription<?>> listeners = subscriptions.get(subscription.capability().id());
        if (listeners == null) return;
        listeners.remove(subscription);
        if (listeners.isEmpty()) subscriptions.remove(subscription.capability().id());
    }

    private static void requireCompatible(Capability<?> requested, Capability<?> registered) {
        if (!requested.type().equals(registered.type())) {
            throw new IllegalArgumentException(
                "Capability " + requested.id() + " has conflicting types "
                    + registered.type().getName() + " and " + requested.type().getName());
        }
    }

    private record CapabilityEntry<T>(Capability<T> capability, T implementation) {}

    private static final class Subscription<T> {
        private final Capability<T> capability;
        private final Consumer<T> available;
        private final Runnable unavailable;
        private boolean open = true;
        private boolean present;

        private Subscription(Capability<T> capability, Consumer<T> available, Runnable unavailable) {
            this.capability = capability;
            this.available = available;
            this.unavailable = unavailable;
        }

        private Capability<T> capability() {
            return capability;
        }

        private void publishAvailable(CapabilityEntry<?> entry) {
            if (!open) return;
            requireCompatible(capability, entry.capability());
            present = true;
            available.accept(capability.type().cast(entry.implementation()));
        }

        private void publishUnavailable(CapabilityEntry<?> entry) {
            if (!open || !present) return;
            requireCompatible(capability, entry.capability());
            present = false;
            unavailable.run();
        }

        private boolean close() {
            if (!open) return false;
            open = false;
            present = false;
            return true;
        }
    }
}
