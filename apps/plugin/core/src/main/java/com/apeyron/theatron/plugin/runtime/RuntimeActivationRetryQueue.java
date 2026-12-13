package com.apeyron.theatron.plugin.runtime;

import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Schedules the existing publisher: one running attempt, one latest candidate and one boot restore. */
public final class RuntimeActivationRetryQueue implements AutoCloseable {
    @FunctionalInterface public interface Attempt { ActivationResult run(BooleanSupplier stillCurrent) throws Exception; }
    private static final class Work {
        final Attempt attempt;
        final long epoch;
        final boolean deployment;
        final java.util.concurrent.CompletableFuture<ActivationResult> completion = new java.util.concurrent.CompletableFuture<>();
        boolean waiting;
        Work(Attempt attempt, long epoch, boolean deployment) { this.attempt = java.util.Objects.requireNonNull(attempt); this.epoch = epoch; this.deployment = deployment; }
    }
    private final RuntimeIoExecutor io;
    private final Consumer<Throwable> errors;
    private Work restore;
    private Work candidate;
    private Work running;
    private long epoch;
    private boolean closed;

    public RuntimeActivationRetryQueue(RuntimeIoExecutor io, Consumer<Throwable> errors) {
        this.io = java.util.Objects.requireNonNull(io);
        this.errors = java.util.Objects.requireNonNull(errors);
    }
    public synchronized java.util.concurrent.CompletableFuture<ActivationResult> restore(Attempt attempt) {
        if (closed) return java.util.concurrent.CompletableFuture.completedFuture(superseded());
        retire(restore);
        restore = new Work(attempt, epoch, false);
        var completion = restore.completion;
        pump();
        return completion;
    }
    public synchronized java.util.concurrent.CompletableFuture<ActivationResult> deploy(Attempt attempt) {
        if (closed) return java.util.concurrent.CompletableFuture.completedFuture(superseded());
        retire(candidate);
        candidate = new Work(attempt, epoch, true);
        var completion = candidate.completion;
        pump();
        return completion;
    }
    private static ActivationResult superseded() { return ActivationResult.failed("superseded", "Runtime work superseded"); }
    private static void retire(Work work) { if (work != null) work.completion.complete(superseded()); }
    /** Invoked by a bounded kernel timer; a deferred attempt never spins on the worker. */
    public synchronized void retry() {
        if (restore != null) restore.waiting = false;
        if (candidate != null) candidate.waiting = false;
        pump();
    }
    /** Unlink/re-enrollment invalidates queued and running authority before accepting new work. */
    public synchronized void clear() { epoch++; retire(restore); retire(candidate); restore = null; candidate = null; }
    @Override public synchronized void close() { closed = true; clear(); }

    private synchronized boolean owns(Work work) {
        return !closed && work.epoch == epoch && (work == candidate || work == restore);
    }
    private void pump() {
        if (closed || running != null) return;
        Work work = candidate != null && !candidate.waiting ? candidate
            : restore != null && !restore.waiting ? restore : null;
        if (work == null) return;
        running = work;
        io.submit(() -> {
            if (!owns(work)) return ActivationResult.failed("superseded", "Runtime work superseded");
            try { return java.util.Objects.requireNonNull(work.attempt.run(() -> owns(work)), "Runtime attempt result"); }
            catch (Exception | LinkageError failure) { throw new java.util.concurrent.CompletionException(failure); }
        }, () -> null).whenComplete((result, failure) -> complete(work, result, failure));
    }
    private synchronized void complete(Work work, ActivationResult result, Throwable failure) {
        if (running != work) return;
        running = null;
        if (!closed && epoch == work.epoch) {
            if (failure == null && (result == null || result.status() == ActivationStatus.DEFERRED)) {
                work.waiting = true; // Rejected worker submissions stay owned and retry on tick, too.
            } else {
                if (work.deployment && result != null && result.ok()) { retire(restore); restore = null; }
                if (candidate == work) {
                    candidate = null;
                } else if (restore == work) restore = null;
                if (failure == null) work.completion.complete(result);
                else work.completion.completeExceptionally(failure);
                if (failure != null) {
                    try { errors.accept(failure); } catch (RuntimeException ignored) { /* diagnostics do not stop the queue */ }
                }
            }
        }
        pump();
    }
}
