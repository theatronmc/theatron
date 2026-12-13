package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.runtime.RuntimePublicationGate;

import java.util.Objects;
import java.util.concurrent.atomic.AtomicReference;

/** Lock-free read projection of the single active immutable HUD plan. */
final class ActiveHudRuntime implements AutoCloseable {
    private final AtomicReference<HudPlan> active;

    ActiveHudRuntime(HudPlan initial) {
        active = new AtomicReference<>(Objects.requireNonNull(initial, "initial HUD plan"));
    }

    HudPlan activate(HudPlan next) {
        return active.getAndSet(Objects.requireNonNull(next, "HUD plan"));
    }

    HudPlan snapshot() {
        return RuntimePublicationGate.read(active::get);
    }

    @Override
    public void close() {
        HudPlan current = active.get();
        active.set(HudPlan.empty(current.presentationInputHash()));
    }
}
