package com.apeyron.theatron.api.gesture;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.Objects;
import java.util.UUID;

/**
 * Flow-facing Gesture intents (ADR-0111). Playing a Gesture is a Presentation Action: it is seen
 * only by viewers who loaded the active pack, so a valid intent is always accepted and the caller
 * continues at once. Renderer refusals (no pack, uncaptured skin, audience conflict, capacity,
 * unknown clip, unavailable NPC) are the provider's diagnostics, never a Branch Failure.
 *
 * <p>This is an ephemeral presentation surface, not an at-most-once operation: nothing is replayed
 * or recovered after a restart. Calls happen on the server thread and never block it.</p>
 */
public interface GestureEffectsContract {
    String VERSION = "1.0.0";
    String NPC_KIND = "theatron:npc";
    int MAX_LOOP_SECONDS = 60;
    Capability<GestureEffectsContract> CAPABILITY = new Capability<>("theatron:gesture-effects", GestureEffectsContract.class);

    /** Who sees the Gesture: only the Triggering Player, or every player currently tracking the NPC. */
    enum Audience { PRIVATE, NEARBY }

    enum Mode { ONCE, LOOP }

    /** One play of the clip, or a loop bounded by the authored 1–60 seconds. */
    record Playback(Mode mode, int durationSeconds) {
        public Playback {
            Objects.requireNonNull(mode, "mode");
            if (mode == Mode.ONCE ? durationSeconds != 0 : durationSeconds < 1 || durationSeconds > MAX_LOOP_SECONDS)
                throw new IllegalArgumentException("A Gesture plays once, or loops for 1 to 60 seconds");
        }
        public static Playback once() { return new Playback(Mode.ONCE, 0); }
        public static Playback loop(int durationSeconds) { return new Playback(Mode.LOOP, durationSeconds); }
    }

    /** Play {@code clip} on the referenced NPC for {@code playerId}, the Triggering Player. */
    record Request(UUID playerId, RuntimeResourceReference npc, String clip, Audience audience, Playback playback) {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(npc, "npc");
            if (!NPC_KIND.equals(npc.kind())) throw new IllegalArgumentException("NPC reference required");
            if (!GestureIds.isValid(clip)) throw new IllegalArgumentException("Gesture clip id must be a namespaced key");
            Objects.requireNonNull(audience, "audience");
            Objects.requireNonNull(playback, "playback");
        }
    }

    /** Accepts the intent and returns immediately; whether and to whom it renders is not reported. */
    void play(Request request);
}
