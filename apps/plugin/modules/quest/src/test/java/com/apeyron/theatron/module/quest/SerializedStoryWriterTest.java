package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.AsyncExecutor;
import org.junit.jupiter.api.Test;

import java.util.concurrent.CompletionException;
import java.util.concurrent.RejectedExecutionException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class SerializedStoryWriterTest {
    @Test
    void rejectsBeyondItsBoundWithoutDroppingAcceptedWork() {
        DeferredExecutor executor = new DeferredExecutor();
        SerializedStoryWriter writer = new SerializedStoryWriter(executor, 2);

        var first = writer.submit(() -> 1);
        var second = writer.submit(() -> 2);
        var rejected = writer.submit(() -> 3);

        CompletionException failure = assertThrows(CompletionException.class, rejected::join);
        assertInstanceOf(RejectedExecutionException.class, failure.getCause());

        executor.run();
        assertEquals(1, first.join());
        assertEquals(2, second.join());
    }

    @Test
    void reportsExecutorRejectionInsteadOfWedgingTheQueue() {
        SerializedStoryWriter writer = new SerializedStoryWriter(
            task -> { throw new RejectedExecutionException("shutting down"); },
            2
        );

        CompletionException failure = assertThrows(
            CompletionException.class,
            () -> writer.submit(() -> 1).join()
        );

        assertInstanceOf(RejectedExecutionException.class, failure.getCause());
    }

    private static final class DeferredExecutor implements AsyncExecutor {
        private Runnable task;

        @Override public void execute(Runnable task) {
            this.task = task;
        }

        void run() {
            task.run();
        }
    }
}
