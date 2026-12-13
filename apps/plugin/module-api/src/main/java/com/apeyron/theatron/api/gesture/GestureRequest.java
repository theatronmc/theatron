package com.apeyron.theatron.api.gesture;

import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

/** Semantic gesture request. Provider implementations validate its data and return typed outcomes. */
public record GestureRequest(
    String gestureId, RenderTarget target, ViewPolicy viewPolicy, Set<UUID> participants, Playback playback
) {
    public GestureRequest(String gestureId, RenderTarget target, ViewPolicy viewPolicy, Set<UUID> participants) {
        this(gestureId, target, viewPolicy, participants, Playback.talk());
    }
    public GestureRequest {
        participants = participants == null
            ? Set.of()
            : Collections.unmodifiableSet(new LinkedHashSet<>(participants));
    }

    public enum Mode { ONCE, LOOP, HOLD_LAST }
    /**
     * How a request meets the active Gesture on the same subject and audience. {@code SUSPEND} pauses
     * that Gesture (its handle stays active) and resumes it with a crossfade once the suspending
     * Gesture completes or is closed; closing the paused Gesture closes the suspending one too.
     * At most one Gesture is suspended per subject and audience: suspending over a Gesture that already
     * suspends another replaces it.
     */
    public enum Interruption { REPLACE, QUEUE, IGNORE_LOWER_PRIORITY, SUSPEND }
    public record Playback(Mode mode, Interruption interruption, int priority, int maximumDurationMs) {
        public Playback {
            if (mode == null || interruption == null || priority < 0 || priority > 100
                || maximumDurationMs < 1 || maximumDurationMs > 600_000)
                throw new IllegalArgumentException("Invalid bounded gesture playback policy");
        }
        public static Playback talk() { return new Playback(Mode.LOOP, Interruption.REPLACE, 0, 600_000); }
    }
}
