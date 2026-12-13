package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.gesture.NpcRenderTargetProvider;
import com.apeyron.theatron.api.gesture.NpcRenderTargetResult;
import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/** Main-thread gate and generation ledger for Citizens-owned render snapshots. */
final class CitizensNpcRenderTargets implements NpcRenderTargetProvider, AutoCloseable {
    private final MainThread mainThread;
    private final CitizensRenderTargetSource source;
    private final AtomicBoolean closed = new AtomicBoolean();
    private final Set<CompletableFuture<NpcRenderTargetResult>> pending =
        ConcurrentHashMap.newKeySet();
    /** Accessed only by work dispatched through {@link #mainThread}. */
    private final Map<String, GenerationState> generations = new HashMap<>();
    private long generationSequence;

    CitizensNpcRenderTargets(MainThread mainThread, CitizensRenderTargetSource source) {
        this.mainThread = Objects.requireNonNull(mainThread, "mainThread");
        this.source = Objects.requireNonNull(source, "source");
    }

    @Override
    public CompletionStage<NpcRenderTargetResult> resolve(String placementKey) {
        if (placementKey == null || placementKey.isBlank()) {
            return CompletableFuture.completedFuture(NpcRenderTargetResult.unavailable(
                NpcRenderTargetResult.Status.INVALID_PLACEMENT_KEY,
                "canonical placement key is required"));
        }
        if (closed.get()) return CompletableFuture.completedFuture(providerUnavailable());

        CompletableFuture<NpcRenderTargetResult> result = new CompletableFuture<>();
        pending.add(result);
        if (closed.get()) {
            pending.remove(result);
            result.complete(providerUnavailable());
            return result;
        }
        try {
            mainThread.execute(() -> completeOnMainThread(placementKey, result));
        } catch (RuntimeException error) {
            pending.remove(result);
            result.complete(providerUnavailable());
        }
        return result;
    }

    private void completeOnMainThread(
        String placementKey, CompletableFuture<NpcRenderTargetResult> result
    ) {
        try {
            if (closed.get()) {
                result.complete(providerUnavailable());
                return;
            }
            CitizensRenderTargetSource.Capture capture = source.capture(placementKey);
            if (capture.status() != NpcRenderTargetResult.Status.AVAILABLE) {
                invalidate(placementKey);
                result.complete(NpcRenderTargetResult.unavailable(capture.status(), capture.detail()));
                return;
            }
            CitizensRenderTargetSource.TargetState state = capture.target().orElseThrow();
            GenerationState previous = generations.get(placementKey);
            long generation = previous != null && previous.matches(state)
                ? previous.generation()
                : ++generationSequence;
            generations.put(placementKey, GenerationState.current(state, generation));
            result.complete(NpcRenderTargetResult.available(new RenderTarget(
                new RenderTarget.Npc(placementKey, state.npcId()), state.entityNetworkId(), state.entityId(), state.world(),
                state.anchor(), state.bodyOrientation(), state.metadata(), state.equipment(), generation, state.skin())));
        } catch (RuntimeException error) {
            result.complete(providerUnavailable());
        } finally {
            pending.remove(result);
        }
    }

    /** Marks snapshots stale when Citizens reports a lifecycle transition. Called on main thread. */
    void invalidate(String placementKey) {
        GenerationState previous = generations.get(placementKey);
        if (previous != null && previous.current()) generations.put(placementKey, previous.invalidated());
    }

    @Override
    public void close() {
        closed.set(true);
        pending.forEach(result -> result.complete(providerUnavailable()));
        pending.clear();
        generations.clear();
    }

    private static NpcRenderTargetResult providerUnavailable() {
        return NpcRenderTargetResult.unavailable(NpcRenderTargetResult.Status.PROVIDER_UNAVAILABLE,
            "NPC render-target capability is unavailable");
    }

    private record GenerationState(
        UUID npcId,
        int entityNetworkId,
        UUID entityId,
        long generation,
        boolean current
    ) {
        private static GenerationState current(CitizensRenderTargetSource.TargetState state, long generation) {
            return new GenerationState(state.npcId(), state.entityNetworkId(), state.entityId(), generation, true);
        }

        private boolean matches(CitizensRenderTargetSource.TargetState state) {
            return current && npcId.equals(state.npcId()) && entityId.equals(state.entityId())
                && entityNetworkId == state.entityNetworkId();
        }

        private GenerationState invalidated() {
            return new GenerationState(npcId, entityNetworkId, entityId, generation, false);
        }
    }
}
