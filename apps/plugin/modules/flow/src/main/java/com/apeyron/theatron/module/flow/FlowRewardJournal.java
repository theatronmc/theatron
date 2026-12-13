package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import com.apeyron.theatron.extensions.sdk.runtime.EntryValue;
import com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/** One live invocation's reward reservations, using the existing module-owned durable authority. */
final class FlowRewardJournal implements InvocationJournal, AutoCloseable {
    record Policy(String actionKey, long cooldownSeconds) {
        Policy { if (actionKey == null || actionKey.isBlank() || cooldownSeconds < 0 || cooldownSeconds > 31536000) throw new IllegalArgumentException("Invalid reward policy"); }
        // Zero means once per publication. Always rewards have no policy entry.
    }
    private record Reservation(String key, long cooldownSeconds) {}
    private final FlowStateStore state;
    private final AsyncExecutor durable;
    private final String deployment, prefix;
    private final Map<String, Policy> policies;
    private final Map<String, Reservation> pending = new ConcurrentHashMap<>();
    private final AtomicBoolean closed = new AtomicBoolean();
    private final LongSupplier clock;
    FlowRewardJournal(FlowStateStore state, AsyncExecutor durable, UUID player, String ownerKey, Map<String, Policy> policies, LongSupplier clock) {
        this.state = state; this.durable = durable; this.deployment = state.activeDeploymentId(); this.policies = Map.copyOf(policies); this.clock = clock;
        this.prefix = "reward:" + deployment + ":" + player + ":" + part(ownerKey) + ":";
    }
    @Override public CompletionStage<Admission> begin(String stepId, String nodeId) {
        var policy = policies.get(nodeId);
        if (policy == null) return CompletableFuture.completedFuture(closed.get() ? Admission.Refuse.INSTANCE : Admission.Execute.INSTANCE);
        return async(() -> {
            if (closed.get() || !deployment.equals(state.activeDeploymentId())) return Admission.Refuse.INSTANCE;
            String key = prefix + part(policy.actionKey());
            boolean reserved = !state.isAmbiguous(key) && (policy.cooldownSeconds() > 0 ? state.reserveCooldown(key, clock.getAsLong()) : state.reserve(key));
            if (!reserved) return Admission.StopBranch.INSTANCE;
            pending.put(stepId, new Reservation(key, policy.cooldownSeconds()));
            if (closed.get()) { pending.remove(stepId); state.markAmbiguous(key); return Admission.Refuse.INSTANCE; }
            return Admission.Execute.INSTANCE;
        });
    }
    @Override public CompletionStage<Boolean> complete(String stepId, ExecutionOutcome.Completed outcome, Map<String, EntryValue> inputs) {
        var reservation = pending.remove(stepId);
        if (reservation == null) return CompletableFuture.completedFuture(!closed.get());
        return async(() -> {
            if (closed.get() || !deployment.equals(state.activeDeploymentId())) { state.markAmbiguous(reservation.key()); return false; }
            boolean committed = reservation.cooldownSeconds() > 0
                ? state.completeCooldownReservation(reservation.key(), clock.getAsLong() + reservation.cooldownSeconds() * 1000)
                : state.completeReservation(reservation.key());
            if (!committed) state.markAmbiguous(reservation.key());
            return committed;
        });
    }
    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        durable.execute(() -> pending.forEach((step, reservation) -> { if (pending.remove(step, reservation)) state.markAmbiguous(reservation.key()); }));
    }
    private <T> CompletionStage<T> async(Supplier<T> task) {
        var result = new CompletableFuture<T>();
        try { durable.execute(() -> { try { result.complete(task.get()); } catch (RuntimeException failure) { result.completeExceptionally(failure); } }); }
        catch (RuntimeException failure) { result.completeExceptionally(failure); }
        return result.minimalCompletionStage();
    }
    private static String part(String value) { return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8)); }
}
