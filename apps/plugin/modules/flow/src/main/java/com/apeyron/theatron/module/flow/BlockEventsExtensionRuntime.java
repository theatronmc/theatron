package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Server-thread subscriptions with deterministic cancellation and bounded ownership. */
final class BlockEventsExtensionRuntime implements BlockEventsExtensionContract, AutoCloseable {
    static final int MAX_SUBSCRIPTIONS = 512;
    private final BooleanSupplier serverThread;
    private final Logger logger;
    private final Set<Subscription> subscriptions = new LinkedHashSet<>();
    private boolean active = true;

    BlockEventsExtensionRuntime(BooleanSupplier serverThread, Logger logger) {
        this.serverThread = Objects.requireNonNull(serverThread);
        this.logger = Objects.requireNonNull(logger);
    }

    @Override public Registration subscribe(Kind kind, Consumer<Occurrence> listener) {
        requireThread();
        if (!active) throw new IllegalStateException("Block event contract is closed");
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(listener, "listener");
        if (subscriptions.size() >= MAX_SUBSCRIPTIONS) throw new IllegalStateException("Block event subscription budget exceeded");
        var subscription = new Subscription(kind, listener);
        subscriptions.add(subscription);
        return () -> { requireThread(); subscriptions.remove(subscription); };
    }

    void emit(Occurrence occurrence) {
        requireThread();
        Objects.requireNonNull(occurrence);
        if (!active) return;
        for (var subscription : List.copyOf(subscriptions)) {
            if (!active) break;
            if (subscription.kind != occurrence.kind() || !subscriptions.contains(subscription)) continue;
            try { subscription.listener.accept(occurrence); }
            catch (RuntimeException failure) { logger.log(Level.WARNING, "Extension block subscription failed", failure); }
        }
    }

    private void requireThread() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Block event contract requires the server thread");
    }

    /** Called by the module lifecycle after removing the listener and revoking the binding. */
    @Override public void close() { active = false; subscriptions.clear(); }

    // Identity semantics let the same callback own independently cancellable registrations.
    private static final class Subscription {
        final Kind kind;
        final Consumer<Occurrence> listener;
        Subscription(Kind kind, Consumer<Occurrence> listener) { this.kind = kind; this.listener = listener; }
    }
}
