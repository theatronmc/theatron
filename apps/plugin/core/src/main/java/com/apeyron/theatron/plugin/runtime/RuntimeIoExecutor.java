package com.apeyron.theatron.plugin.runtime;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

public final class RuntimeIoExecutor implements AutoCloseable {

    private final ThreadPoolExecutor executor;

    public RuntimeIoExecutor(String threadName, int queueCapacity) {
        if (queueCapacity < 1) throw new IllegalArgumentException("queueCapacity must be positive");
        this.executor = new ThreadPoolExecutor(
            1,
            1,
            0L,
            TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(queueCapacity),
            daemonFactory(threadName),
            new ThreadPoolExecutor.AbortPolicy());
    }

    public <T> CompletableFuture<T> submit(Supplier<T> work, Supplier<T> rejected) {
        CompletableFuture<T> future = new CompletableFuture<>();
        Runnable command = command(work, future);
        try {
            executor.execute(command);
        } catch (RejectedExecutionException e) {
            future.complete(rejected.get());
        }
        return future;
    }

    /** Blocks an off-thread caller until critical work enters the ordered runtime lane. */
    public <T> CompletableFuture<T> submitCritical(Supplier<T> work) {
        CompletableFuture<T> future = new CompletableFuture<>();
        Runnable command = command(work, future);
        try {
            try {
                executor.execute(command);
            } catch (RejectedExecutionException saturated) {
                if (executor.isShutdown()) throw saturated;
                executor.getQueue().put(command);
            }
            if (executor.isShutdown() && executor.remove(command)) {
                future.completeExceptionally(new RejectedExecutionException("runtime executor is closed"));
            }
        } catch (RejectedExecutionException closed) {
            future.completeExceptionally(closed);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            future.completeExceptionally(interrupted);
        }
        return future;
    }

    private <T> Runnable command(Supplier<T> work, CompletableFuture<T> future) {
        return new RuntimeCommand<>(work, future);
    }

    @Override
    public void close() {
        RejectedExecutionException closed = new RejectedExecutionException("runtime executor is closed");
        for (Runnable dropped : executor.shutdownNow()) {
            if (dropped instanceof RuntimeCommand<?> command) command.reject(closed);
        }
    }

    private static ThreadFactory daemonFactory(String threadName) {
        return task -> {
            Thread thread = new Thread(task, threadName);
            thread.setDaemon(true);
            return thread;
        };
    }

    private static final class RuntimeCommand<T> implements Runnable {
        private final Supplier<T> work;
        private final CompletableFuture<T> future;

        private RuntimeCommand(Supplier<T> work, CompletableFuture<T> future) {
            this.work = work;
            this.future = future;
        }

        @Override
        public void run() {
            try {
                RuntimeThreadGuards.assertNotMainThread("I/O runtime");
                future.complete(work.get());
            } catch (Throwable error) {
                future.completeExceptionally(error);
            }
        }

        private void reject(Throwable error) {
            future.completeExceptionally(error);
        }
    }
}
