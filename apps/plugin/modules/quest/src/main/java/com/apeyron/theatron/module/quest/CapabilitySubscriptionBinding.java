package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.Registration;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

final class CapabilitySubscriptionBinding {
    private static final Registration NOOP = () -> {};

    private CapabilitySubscriptionBinding() {}

    static <T> Registration bind(
        CapabilityRegistry capabilities,
        Capability<T> capability,
        Function<T, Registration> subscribe
    ) {
        AtomicBoolean open = new AtomicBoolean(true);
        AtomicReference<Registration> subscription = new AtomicReference<>(NOOP);
        Registration watcher = capabilities.watch(capability, available -> {
            if (!open.get()) return;
            subscription.getAndSet(NOOP).close();
            subscription.set(subscribe.apply(available));
        }, () -> subscription.getAndSet(NOOP).close());
        return () -> {
            if (!open.compareAndSet(true, false)) return;
            watcher.close();
            subscription.getAndSet(NOOP).close();
        };
    }
}
