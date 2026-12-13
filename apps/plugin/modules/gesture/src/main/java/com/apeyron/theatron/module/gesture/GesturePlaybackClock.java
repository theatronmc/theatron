package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureRequest;

/**
 * Playback time of one session. Elapsed time excludes any time spent paused by a suspending
 * Gesture, so a resumed Gesture continues where it stopped and its bounds never count the pause.
 */
final class GesturePlaybackClock {
    private final GestureRequest.Playback policy;
    private final int duration, blendIn, blendOut;
    private final long started;
    private long stopAt = Long.MAX_VALUE;
    private long pausedAt = -1;
    private long pausedTotal;
    private long elapsed;
    private double weight;
    private boolean completed;

    GesturePlaybackClock(GestureRequest.Playback policy, int duration, int blendIn, int blendOut, long started) {
        this.policy = policy; this.duration = duration; this.blendIn = blendIn; this.blendOut = blendOut; this.started = started;
    }

    void stop(long now) { stopAt = Math.min(stopAt, playing(now)); }
    void pause(long now) { if (pausedAt < 0) pausedAt = now; }
    void resume(long now) {
        if (pausedAt < 0) return;
        pausedTotal += Math.max(0, now - pausedAt);
        pausedAt = -1;
    }
    void update(long now) {
        elapsed = Math.max(elapsed, playing(now));
        long end = policy.mode() == GestureRequest.Mode.ONCE ? Math.min(duration, policy.maximumDurationMs()) : policy.maximumDurationMs();
        long stop = Math.min(end, stopAt);
        double incoming = blendIn == 0 ? 1 : Math.min(1, (double) elapsed / blendIn);
        double outgoing = elapsed < stop ? 1 : blendOut == 0 ? 0 : Math.max(0, 1 - (double) (elapsed - stop) / blendOut);
        weight = Math.min(incoming, outgoing);
        completed = elapsed >= stop + blendOut;
    }
    private long playing(long now) {
        long paused = pausedTotal + (pausedAt < 0 ? 0 : Math.max(0, now - pausedAt));
        return Math.max(0, now - started - paused);
    }
    long elapsedMs() { return elapsed; }
    double weight() { return weight; }
    boolean completed() { return completed; }
    CompiledGesture.Mode mode() { return CompiledGesture.Mode.valueOf(policy.mode().name()); }
}
