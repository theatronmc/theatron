package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureRequest;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class GesturePlaybackClockTest {
    @Test void samplesNowWithoutReplayingFramesAndFinishesOnceAfterBlendOut() {
        var clock = clock(GestureRequest.Mode.ONCE);
        clock.update(100); assertEquals(0, clock.weight());
        clock.update(200); assertEquals(.5, clock.weight());
        clock.update(10_000); assertEquals(9900, clock.elapsedMs()); assertTrue(clock.completed());
        clock.update(200); assertEquals(9900, clock.elapsedMs()); assertTrue(clock.completed());
    }
    @Test void loopAndHoldRemainBoundedAndCancellationIsIdempotent() {
        for (var mode : new GestureRequest.Mode[]{GestureRequest.Mode.LOOP, GestureRequest.Mode.HOLD_LAST}) {
            var clock = clock(mode);
            clock.update(3000); assertFalse(clock.completed());
            clock.stop(3000); clock.stop(3100); clock.update(3100);
            assertEquals(.5, clock.weight());
            clock.update(3200); assertTrue(clock.completed());
            var bounded = clock(mode); bounded.update(10_300); assertTrue(bounded.completed());
        }
    }
    private static GesturePlaybackClock clock(GestureRequest.Mode mode) {
        return new GesturePlaybackClock(new GestureRequest.Playback(mode, GestureRequest.Interruption.REPLACE, 0, 10_000),
            2400, 200, 200, 100);
    }
}
