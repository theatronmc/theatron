package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;

import java.util.ArrayDeque;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;

/** One ordered durable queue backed by the kernel-owned executor. */
final class SerializedStoryWriter {
    private static final int DEFAULT_MAX_PENDING = 4_096;
    private final AsyncExecutor executor;
    private final int maxPending;
    private final ArrayDeque<Job<?>> queue = new ArrayDeque<>();
    private boolean draining;
    private boolean closed;

    SerializedStoryWriter(AsyncExecutor executor) {
        this(executor, DEFAULT_MAX_PENDING);
    }

    SerializedStoryWriter(AsyncExecutor executor, int maxPending) {
        this.executor = executor;
        if (maxPending < 1) throw new IllegalArgumentException("Story State queue capacity must be positive");
        this.maxPending = maxPending;
    }

    synchronized <T> CompletableFuture<T> submit(Callable<T> task) {
        CompletableFuture<T> result = new CompletableFuture<>();
        if (closed) {
            result.completeExceptionally(new IllegalStateException("Story State is unavailable"));
            return result;
        }
        if (queue.size() >= maxPending) {
            result.completeExceptionally(new RejectedExecutionException("Story State writer queue is full"));
            return result;
        }
        queue.addLast(new Job<>(task, result));
        if (!draining) {
            draining = true;
            try {
                executor.execute(this::drain);
            } catch (RuntimeException error) {
                draining = false;
                queue.removeLast();
                result.completeExceptionally(error);
            }
        }
        return result;
    }

    synchronized void close() {
        closed = true;
    }

    private void drain() {
        while (true) {
            Job<?> job;
            synchronized (this) {
                job = queue.pollFirst();
                if (job == null) {
                    draining = false;
                    return;
                }
            }
            job.run();
        }
    }

    private record Job<T>(Callable<T> task, CompletableFuture<T> result) {
        void run() {
            try {
                result.complete(task.call());
            } catch (Throwable error) {
                result.completeExceptionally(error);
            }
        }
    }
}
