package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemObservation;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;

/** Content owns native admission and lifetime; Flow alone executes the qualified graph. */
final class ItemProgramInvocations implements AutoCloseable {
    private static final int MAX_RUNNING = 32;
    private record Key(UUID player, String item, String binding) {}
    private static final class Call {
        CompletableFuture<FlowInvocationContract.Result> future;
        boolean retired;
        void cancel() { retired = true; if (future != null) future.cancel(false); }
    }
    private final ActiveContentRuntime content;
    private final MainThread main;
    private final Runnable requireThread;
    private final Map<Key, Call> running = new HashMap<>();
    private final List<Call> pendingRetirement = new ArrayList<>();
    private final Set<UUID> retiringPlayers = new HashSet<>();
    private FlowInvocationContract host;
    private boolean paused;
    private boolean closed;

    ItemProgramInvocations(ActiveContentRuntime content, MainThread main, Runnable requireThread) {
        this.content = content; this.main = main; this.requireThread = requireThread;
    }

    void bind(FlowInvocationContract next) {
        requireThread.run();
        if (closed || host == next) return;
        boolean wasPaused = paused;
        pause();
        host = next;
        retirePending();
        paused = wasPaused;
    }

    /**
     * {@code origin} is the chain this observation belongs to. Each program runs inside the frame it
     * admits: the host carries that frame to every later step, so ability damage the program deals
     * knows its depth, Item and binding. The reservation below stops only this binding re-entering
     * while it runs; the depth cap belongs to the ability operation, whatever reservation there is.
     */
    void observe(ItemEventsContract.Occurrence occurrence, AbilityCausation origin, BooleanSupplier currentPlayer) {
        requireThread.run();
        if (closed || paused || host == null || occurrence.sourceId().isEmpty()
            || retiringPlayers.contains(occurrence.playerId())) return;
        var generation = content.generation();
        var target = host;
        for (var route : generation.plan().interactionPrograms()) {
            if (closed || paused || host != target || content.generation() != generation || !currentPlayer.getAsBoolean()) return;
            if (!route.itemKey().equals(occurrence.item().item().key()) || route.kind() != occurrence.kind()
                || !route.filter().matches(occurrence)) continue;
            var key = new Key(occurrence.playerId(), route.itemKey(), route.bindingId());
            if (running.containsKey(key) || running.size() >= MAX_RUNNING) continue;
            var call = new Call();
            running.put(key, call); // Reserve before any host callback or graph execution can reenter.
            try {
                var frame = origin.admitting(occurrence.item().item(), Optional.of(route.bindingId()));
                call.future = AbilityCausation.within(frame, () -> target.invoke(route.graphKey(), route.root(),
                    ItemObservation.event(occurrence))).toCompletableFuture();
                call.future.whenComplete((result, failure) -> main.execute(() -> {
                    requireThread.run(); running.remove(key, call);
                }));
                if (call.retired || closed || paused || host != target || content.generation() != generation
                    || !currentPlayer.getAsBoolean()) {
                    running.remove(key, call); call.cancel();
                    return;
                }
            } catch (RuntimeException failure) {
                boolean retired = call.retired;
                running.remove(key, call); call.cancel();
                if (retired) return;
                // A refused/failed invocation is never retried: it may already have applied effects.
            }
        }
    }

    /** Invalidate without callback-producing cancellation inside the publication gate. */
    void pause() {
        requireThread.run(); paused = true;
        for (var call : running.values()) { call.retired = true; pendingRetirement.add(call); }
        running.clear();
    }

    void afterPublication() {
        requireThread.run();
        retirePending();
        if (!closed) paused = false;
    }

    void retirePlayer(UUID player) {
        requireThread.run();
        if (!retiringPlayers.add(player)) return;
        try {
            var retired = new ArrayList<Call>();
            running.entrySet().removeIf(entry -> {
                if (!entry.getKey().player().equals(player)) return false;
                retired.add(entry.getValue()); return true;
            });
            retired.forEach(Call::cancel);
        } finally { retiringPlayers.remove(player); }
    }

    private void retirePending() {
        var retired = List.copyOf(pendingRetirement); pendingRetirement.clear();
        retired.forEach(Call::cancel);
    }

    @Override public void close() {
        requireThread.run();
        if (closed) return;
        closed = true; pause(); host = null; retirePending();
    }
}
