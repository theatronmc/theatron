package com.apeyron.theatron.api;

import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

/** Bounded call into a module-owned main-thread scheduler that may reject work during shutdown. */
public final class MainThreadCall {
    public static final Duration DEFAULT_ACCEPT_TIMEOUT = Duration.ofSeconds(10);

    private MainThreadCall() {}

    public static void run(MainThread mainThread, CheckedRunnable mutation) throws Exception {
        run(mainThread, DEFAULT_ACCEPT_TIMEOUT, mutation);
    }

    public static void run(MainThread mainThread, Duration acceptTimeout, CheckedRunnable mutation)
        throws Exception {
        Objects.requireNonNull(mainThread, "main thread");
        Objects.requireNonNull(acceptTimeout, "main-thread acceptance timeout");
        Objects.requireNonNull(mutation, "main-thread mutation");
        long timeoutMillis = acceptTimeout.toMillis();
        if (timeoutMillis < 1) throw new IllegalArgumentException("main-thread acceptance timeout must be positive");

        AtomicReference<State> state = new AtomicReference<>(State.PENDING);
        CompletableFuture<Void> result = new CompletableFuture<>();
        try {
            mainThread.execute(() -> {
                if (!state.compareAndSet(State.PENDING, State.RUNNING)) return;
                try {
                    mutation.run();
                    result.complete(null);
                } catch (Throwable error) {
                    result.completeExceptionally(error);
                } finally {
                    state.set(State.COMPLETE);
                }
            });
        } catch (RuntimeException schedulingFailure) {
            state.compareAndSet(State.PENDING, State.CANCELLED);
            throw schedulingFailure;
        }

        try {
            result.get(timeoutMillis, TimeUnit.MILLISECONDS);
        } catch (TimeoutException timeout) {
            if (state.compareAndSet(State.PENDING, State.CANCELLED)) {
                throw new IllegalStateException("main-thread scheduler did not accept the transition", timeout);
            }
            awaitRunning(result);
        } catch (InterruptedException interrupted) {
            if (state.compareAndSet(State.PENDING, State.CANCELLED)) {
                Thread.currentThread().interrupt();
                throw interrupted;
            }
            awaitRunningAfterInterrupt(result, interrupted);
            Thread.currentThread().interrupt();
            throw interrupted;
        } catch (ExecutionException failure) {
            rethrow(failure.getCause());
        }
    }

    private static void awaitRunning(CompletableFuture<Void> result) throws Exception {
        try {
            result.get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw interrupted;
        } catch (ExecutionException failure) {
            rethrow(failure.getCause());
        }
    }

    private static void awaitRunningAfterInterrupt(
        CompletableFuture<Void> result,
        InterruptedException interrupted
    ) {
        boolean complete = false;
        while (!complete) {
            try {
                result.get();
                complete = true;
            } catch (InterruptedException repeated) {
                interrupted.addSuppressed(repeated);
            } catch (ExecutionException failure) {
                interrupted.addSuppressed(failure.getCause());
                complete = true;
            }
        }
    }

    private static void rethrow(Throwable cause) throws Exception {
        if (cause instanceof Exception exception) throw exception;
        if (cause instanceof Error fatal) throw fatal;
        throw new RuntimeException(cause);
    }

    @FunctionalInterface
    public interface CheckedRunnable {
        void run() throws Exception;
    }

    private enum State { PENDING, RUNNING, COMPLETE, CANCELLED }
}
