package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import com.apeyron.theatron.api.MainThreadCall;
import com.apeyron.theatron.api.MainThreadCall.CheckedRunnable;

import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Uses short primary-thread phases for apply, publish and finalization; pointer/provider I/O
 * waits stay on the caller. A failing visible phase compensates before returning the primary
 * thread, so queued gameplay cannot observe a partially failed publication or finalization.
 */
public final class MainThreadRuntimeAtomicTransition implements RuntimeAtomicTransition {
    private final MainThread mainThread;
    private final Duration acceptanceTimeout;

    public MainThreadRuntimeAtomicTransition(MainThread mainThread) {
        this(mainThread, MainThreadCall.DEFAULT_ACCEPT_TIMEOUT);
    }

    MainThreadRuntimeAtomicTransition(MainThread mainThread, Duration acceptanceTimeout) {
        this.mainThread = Objects.requireNonNull(mainThread, "main thread");
        this.acceptanceTimeout = Objects.requireNonNull(acceptanceTimeout, "acceptance timeout");
    }

    @Override
    public void execute(
        CheckedRunnable apply,
        CheckedRunnable commit,
        CheckedRunnable publish,
        CheckedRunnable awaitDurability,
        CheckedRunnable finalizePublication,
        CheckedRunnable compensate,
        CheckedRunnable awaitCompensationDurability
    )
        throws Exception {
        Objects.requireNonNull(apply, "apply");
        Objects.requireNonNull(commit, "commit");
        Objects.requireNonNull(publish, "publish");
        Objects.requireNonNull(awaitDurability, "await durability");
        Objects.requireNonNull(finalizePublication, "finalize publication");
        Objects.requireNonNull(compensate, "compensate");
        Objects.requireNonNull(awaitCompensationDurability, "await compensation durability");
        boolean interrupted = false;
        CompensationState compensation = new CompensationState();
        MainOutcome applied = runCompensatableOnMain(apply, compensate, compensation);
        interrupted |= applied.interrupted();
        Throwable failure = applied.failure();
        if (failure == null) {
            failure = run(commit);
            interrupted |= Thread.interrupted();
        }
        if (failure == null) {
            MainOutcome published = runCompensatableOnMain(publish, compensate, compensation);
            interrupted |= published.interrupted();
            failure = published.failure();
        }
        if (failure == null) {
            failure = run(awaitDurability);
            interrupted |= Thread.interrupted();
        }
        if (failure == null) {
            MainOutcome finalized = runCompensatableOnMain(finalizePublication, compensate, compensation);
            interrupted |= finalized.interrupted();
            failure = finalized.failure();
        }
        if (failure != null) {
            if (!compensation.attempted) {
                MainOutcome compensated = onMain(() -> {
                    compensation.attempted = true;
                    compensate.run();
                });
                interrupted |= compensated.interrupted();
                compensation.failure = compensated.failure();
                if (compensation.failure != null) failure.addSuppressed(compensation.failure);
            }
            if (compensation.failure == null) {
                Throwable durabilityFailure = run(awaitCompensationDurability);
                interrupted |= Thread.interrupted();
                if (durabilityFailure != null) failure.addSuppressed(durabilityFailure);
            }
        }
        if (interrupted) Thread.currentThread().interrupt();
        if (failure != null) rethrow(failure);
    }

    private MainOutcome runCompensatableOnMain(
        CheckedRunnable task, CheckedRunnable compensate, CompensationState compensation
    ) throws Exception {
        return onMain(() -> RuntimePublicationGate.publish(() -> {
            Throwable failure = run(task);
            if (failure == null) return;
            compensation.attempted = true;
            compensation.failure = run(compensate);
            if (compensation.failure != null) failure.addSuppressed(compensation.failure);
            rethrow(failure);
        }));
    }

    private static final class CompensationState {
        private boolean attempted;
        private Throwable failure;
    }

    private MainOutcome onMain(CheckedRunnable task) {
        try { return runOnMain(task); }
        catch (Exception | LinkageError | AssertionError failure) {
            return new MainOutcome(failure, Thread.interrupted());
        }
    }

    private MainOutcome runOnMain(CheckedRunnable task) throws Exception {
        AtomicReference<State> state = new AtomicReference<>(State.PENDING);
        CompletableFuture<Throwable> finished = new CompletableFuture<>();
        mainThread.execute(() -> {
            if (!state.compareAndSet(State.PENDING, State.RUNNING)) return;
            try { finished.complete(run(task)); }
            finally { state.set(State.COMPLETE); }
        });
        try {
            return new MainOutcome(finished.get(acceptanceTimeout.toMillis(), TimeUnit.MILLISECONDS), false);
        } catch (TimeoutException timeout) {
            if (state.compareAndSet(State.PENDING, State.CANCELLED)) {
                throw new IllegalStateException("main-thread scheduler did not accept the runtime transition", timeout);
            }
            Wait<Throwable> wait = awaitUninterruptibly(finished, null);
            return new MainOutcome(wait.value(), wait.interrupted() != null);
        } catch (InterruptedException interruption) {
            if (state.compareAndSet(State.PENDING, State.CANCELLED)) {
                Thread.currentThread().interrupt();
                throw interruption;
            }
            Wait<Throwable> wait = awaitUninterruptibly(finished, interruption);
            return new MainOutcome(wait.value(), true);
        }
    }

    private static Throwable run(CheckedRunnable task) {
        try { task.run(); return null; }
        catch (Throwable failure) { return failure; }
    }

    private static <T> Wait<T> awaitUninterruptibly(
        CompletableFuture<T> future,
        InterruptedException interrupted
    ) throws Exception {
        while (true) {
            try {
                return new Wait<>(future.get(), interrupted);
            } catch (InterruptedException repeated) {
                if (interrupted == null) interrupted = repeated;
                else interrupted.addSuppressed(repeated);
            } catch (ExecutionException failure) {
                rethrow(failure.getCause());
                throw new AssertionError("unreachable");
            }
        }
    }

    private static void rethrow(Throwable failure) throws Exception {
        if (failure instanceof Exception exception) throw exception;
        if (failure instanceof Error error) throw error;
        throw new RuntimeException(failure);
    }

    private enum State { PENDING, RUNNING, CANCELLED, COMPLETE }
    private record MainOutcome(Throwable failure, boolean interrupted) {}
    private record Wait<T>(T value, InterruptedException interrupted) {}
}
