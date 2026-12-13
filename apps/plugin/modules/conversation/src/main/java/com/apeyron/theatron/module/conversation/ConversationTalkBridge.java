package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.gesture.GestureHandle;
import com.apeyron.theatron.api.gesture.GestureIds;
import com.apeyron.theatron.api.gesture.GestureProvider;
import com.apeyron.theatron.api.gesture.GestureRequest;
import com.apeyron.theatron.api.gesture.NpcRenderTargetProvider;
import com.apeyron.theatron.api.gesture.ViewPolicy;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class ConversationTalkBridge {
    private final Supplier<GestureProvider> gestures;
    private final Supplier<NpcRenderTargetProvider> targets;
    private final Consumer<Runnable> scheduler;
    private final Consumer<String> degradation;
    private final Map<String, Pending> sessions = new HashMap<>();

    ConversationTalkBridge(Supplier<GestureProvider> gestures, Supplier<NpcRenderTargetProvider> targets,
        Consumer<Runnable> scheduler) {
        this(gestures, targets, scheduler, reason -> {});
    }
    ConversationTalkBridge(Supplier<GestureProvider> gestures, Supplier<NpcRenderTargetProvider> targets,
        Consumer<Runnable> scheduler, Consumer<String> degradation) {
        this.gestures = gestures;
        this.targets = targets;
        this.scheduler = scheduler;
        this.degradation = degradation;
    }

    synchronized void open(String sessionId, UUID participant, String placement) {
        if (sessions.containsKey(sessionId)) return;
        GestureProvider provider = gestures.get();
        NpcRenderTargetProvider resolver = targets.get();
        if (provider == null || resolver == null) { degradation.accept("provider-unavailable"); return; }
        Pending pending = new Pending();
        sessions.put(sessionId, pending);
        try {
            resolver.resolve(placement).whenComplete((result, failure) -> scheduler.accept(() -> {
                synchronized (ConversationTalkBridge.this) {
                    if (sessions.get(sessionId) != pending) return;
                    if (failure != null || result == null || result.target().isEmpty()
                        || gestures.get() != provider || targets.get() != resolver) {
                        degradation.accept("target-unavailable"); close(sessionId);
                        return;
                    }
                    try {
                        var outcome = provider.request(new GestureRequest(GestureIds.TALK,
                            result.target().orElseThrow(), ViewPolicy.PRIVATE, Set.of(participant)));
                        pending.handle = outcome.handle();
                        if (pending.handle.terminal()) degradation.accept(outcome.status().name());
                    } catch (RuntimeException | LinkageError ignored) {
                        degradation.accept("request-failed"); close(sessionId);
                    }
                }
            }));
        } catch (RuntimeException | LinkageError ignored) {
            degradation.accept("resolve-failed"); close(sessionId);
        }
    }

    synchronized void close(String sessionId) {
        Pending pending = sessions.remove(sessionId);
        if (pending != null && pending.handle != null) {
            try { pending.handle.close(); }
            catch (RuntimeException | LinkageError ignored) { degradation.accept("cleanup-failed"); }
        }
    }

    synchronized void clear() {
        for (String sessionId : Set.copyOf(sessions.keySet())) close(sessionId);
    }

    private static final class Pending { private GestureHandle handle; }
}
