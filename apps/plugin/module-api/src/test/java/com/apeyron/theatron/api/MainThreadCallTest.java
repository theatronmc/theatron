package com.apeyron.theatron.api;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class MainThreadCallTest {
    @Test
    void silentlyDroppedWorkTimesOutAndCannotRunLate() {
        AtomicReference<Runnable> scheduled = new AtomicReference<>();
        AtomicBoolean mutated = new AtomicBoolean();
        MainThread mainThread = new MainThread() {
            @Override public void execute(Runnable task) { scheduled.set(task); }
            @Override public Registration later(long delayTicks, Runnable task) { throw new UnsupportedOperationException(); }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                throw new UnsupportedOperationException();
            }
        };

        assertThrows(IllegalStateException.class, () -> MainThreadCall.run(
            mainThread, Duration.ofMillis(5), () -> mutated.set(true)));

        scheduled.get().run();
        assertFalse(mutated.get());
    }

    @Test
    void callbackFailureIsReturnedToTheCaller() {
        MainThread mainThread = new MainThread() {
            @Override public void execute(Runnable task) { task.run(); }
            @Override public Registration later(long delayTicks, Runnable task) { throw new UnsupportedOperationException(); }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                throw new UnsupportedOperationException();
            }
        };

        assertThrows(IllegalArgumentException.class,
            () -> MainThreadCall.run(mainThread, () -> { throw new IllegalArgumentException("failed"); }));
    }
}
