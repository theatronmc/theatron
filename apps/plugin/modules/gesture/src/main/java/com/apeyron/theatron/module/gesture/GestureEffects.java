package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.gesture.GestureEffectsContract;
import com.apeyron.theatron.api.gesture.GestureOutcome;
import com.apeyron.theatron.api.gesture.GestureRequest;
import com.apeyron.theatron.api.gesture.NpcRenderTargetProvider;
import com.apeyron.theatron.api.gesture.ViewPolicy;
import java.util.Objects;
import java.util.Set;

/**
 * {@code theatron:gesture-effects}: Flow Gestures as Presentation Actions (ADR-0111). A valid
 * intent always returns normally; whether anyone sees it is counted in the diagnostics, never
 * reported to the Flow. Flow Gestures suspend, so a Conversation's Talk pauses and resumes.
 */
final class GestureEffects implements GestureEffectsContract {
    /** Bound on a single clip's play, a Player Gesture's too; the compiler caps clip duration at 60 s. */
    static final int ONCE_MAXIMUM_MS = 60_000;
    private final ModuleContext context;
    private final CompiledGestureRuntime runtime;
    private int resolving;

    GestureEffects(ModuleContext context, CompiledGestureRuntime runtime) {
        this.context = context;
        this.runtime = runtime;
    }

    @Override public void play(Request request) {
        Objects.requireNonNull(request, "request");
        var provider = context.capabilities().find(NpcRenderTargetProvider.CAPABILITY).orElse(null);
        if (provider == null) {
            runtime.refuse(CompiledGestureRuntime.Refusal.TARGET_UNAVAILABLE, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, "NPC render targets are unavailable");
            return;
        }
        // Resolutions in flight count against the session budget, so a busy Flow cannot queue unbounded work.
        if (resolving >= runtime.limits().sessions()) {
            runtime.refuse(CompiledGestureRuntime.Refusal.CAPACITY, GestureOutcome.Status.REFUSED_CAPACITY, "Too many Gestures waiting for their NPC");
            return;
        }
        resolving++;
        try {
            provider.resolve(request.npc().key()).whenComplete((result, failure) -> context.mainThread().execute(() -> {
                resolving--;
                if (failure != null || result == null || result.target().isEmpty()) {
                    runtime.refuse(CompiledGestureRuntime.Refusal.TARGET_UNAVAILABLE, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE,
                        "NPC " + request.npc().key() + " cannot be rendered" + (result == null ? "" : ": " + result.status()));
                    return;
                }
                start(request, result.target().orElseThrow());
            }));
        } catch (RuntimeException failure) {
            resolving--;
            runtime.refuse(CompiledGestureRuntime.Refusal.TARGET_UNAVAILABLE, GestureOutcome.Status.REFUSED_RENDERER_UNAVAILABLE, "NPC resolution failed");
        }
    }

    private void start(Request request, com.apeyron.theatron.api.gesture.RenderTarget target) {
        boolean nearby = request.audience() == Audience.NEARBY;
        var playback = request.playback().mode() == Mode.LOOP
            ? new GestureRequest.Playback(GestureRequest.Mode.LOOP, GestureRequest.Interruption.SUSPEND, 0, request.playback().durationSeconds() * 1000)
            : new GestureRequest.Playback(GestureRequest.Mode.ONCE, GestureRequest.Interruption.SUSPEND, 0, ONCE_MAXIMUM_MS);
        try {
            // Refusals are counted by the runtime; the handle ends on its own when the clip or loop ends.
            runtime.request(new GestureRequest(request.clip(), target, nearby ? ViewPolicy.TRACKING : ViewPolicy.PRIVATE,
                nearby ? Set.of() : Set.of(request.playerId()), playback));
        } catch (RuntimeException failure) {
            runtime.refuse(CompiledGestureRuntime.Refusal.INVALID_REQUEST, GestureOutcome.Status.REFUSED_INVALID_REQUEST,
                "Gesture request failed: " + failure.getClass().getSimpleName());
        }
    }
}
