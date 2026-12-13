package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class MainThreadRuntimeAtomicTransitionTest {
    private final List<ExecutorService> executors = new ArrayList<>();

    @AfterEach
    void stopExecutors() {
        executors.forEach(ExecutorService::shutdownNow);
    }

    @Test
    void stagedCandidateIsPublishedOnlyDuringTheFinalPrimaryThreadPhase() throws Exception {
        ExecutorService primary = executor("paper-primary");
        ExecutorService caller = executor("runtime-io");
        AtomicReference<String> visible = new AtomicReference<>("old");
        AtomicReference<String> staged = new AtomicReference<>();
        AtomicBoolean published = new AtomicBoolean();
        CountDownLatch applied = new CountDownLatch(1);
        CountDownLatch publishStarted = new CountDownLatch(1);
        CountDownLatch allowPublish = new CountDownLatch(1);
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));

        Future<?> activation = caller.submit(() -> {
            transition.execute(
                () -> {
                    staged.set("candidate");
                    applied.countDown();
                },
                () -> {},
                () -> {
                    publishStarted.countDown();
                    allowPublish.await();
                    visible.set(staged.get());
                    published.set(true);
                },
                () -> {},
                () -> {},
                () -> visible.set("old"),
                () -> {});
            return null;
        });

        assertTrue(applied.await(5, TimeUnit.SECONDS));
        assertTrue(publishStarted.await(5, TimeUnit.SECONDS));
        assertEquals("old", visible.get(), "off-thread readers retain the old provider before finalize");
        Future<String> observer = primary.submit(() -> published.get() + ":" + visible.get());
        assertThrows(TimeoutException.class, () -> observer.get(200, TimeUnit.MILLISECONDS));

        allowPublish.countDown();

        activation.get(5, TimeUnit.SECONDS);
        assertEquals("true:candidate", observer.get(5, TimeUnit.SECONDS));
    }

    @Test
    void applyFailureIsCompensatedBeforeAQueuedObserverCanRun() throws Exception {
        ExecutorService primary = executor("paper-primary");
        ExecutorService caller = executor("runtime-io");
        AtomicReference<String> visible = new AtomicReference<>("old");
        CountDownLatch candidateStaged = new CountDownLatch(1);
        CountDownLatch allowFailure = new CountDownLatch(1);
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));

        Future<?> activation = caller.submit(() -> {
            transition.execute(
                () -> {
                    candidateStaged.countDown();
                    allowFailure.await();
                    throw new IllegalStateException("later participant failed");
                },
                () -> {},
                () -> {},
                () -> {},
                () -> {},
                () -> visible.set("old"),
                () -> {});
            return null;
        });

        assertTrue(candidateStaged.await(5, TimeUnit.SECONDS));
        assertEquals("old", visible.get());
        Future<String> observer = primary.submit(visible::get);
        assertThrows(TimeoutException.class, () -> observer.get(200, TimeUnit.MILLISECONDS));

        allowFailure.countDown();

        ExecutionException failure = assertThrows(
            ExecutionException.class,
            () -> activation.get(5, TimeUnit.SECONDS));
        assertEquals("later participant failed", failure.getCause().getMessage());
        assertEquals("old", observer.get(5, TimeUnit.SECONDS));
    }

    @Test
    void publicationFailureIsCompensatedBeforeAQueuedObserverCanRun() throws Exception {
        ExecutorService primary = executor("paper-primary");
        ExecutorService caller = executor("runtime-io");
        AtomicReference<String> visible = new AtomicReference<>("old");
        CountDownLatch publishStarted = new CountDownLatch(1);
        CountDownLatch allowFailure = new CountDownLatch(1);
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));

        Future<?> activation = caller.submit(() -> {
            transition.execute(
                () -> {},
                () -> {},
                () -> {
                    publishStarted.countDown();
                    allowFailure.await();
                    throw new IllegalStateException("publication failed");
                },
                () -> {},
                () -> {},
                () -> visible.set("old"),
                () -> {});
            return null;
        });

        assertTrue(publishStarted.await(5, TimeUnit.SECONDS));
        Future<String> observer = primary.submit(visible::get);
        assertThrows(TimeoutException.class, () -> observer.get(200, TimeUnit.MILLISECONDS));

        allowFailure.countDown();

        ExecutionException failure = assertThrows(
            ExecutionException.class,
            () -> activation.get(5, TimeUnit.SECONDS));
        assertEquals("publication failed", failure.getCause().getMessage());
        assertEquals("old", observer.get(5, TimeUnit.SECONDS));
    }

    @Test
    void interruptionAfterAcceptanceDoesNotTurnASuccessfulTransitionIntoAFailure() throws Exception {
        ExecutorService primary = executor("paper-primary");
        AtomicReference<String> visible = new AtomicReference<>("old");
        AtomicBoolean interruptedAtReturn = new AtomicBoolean();
        AtomicReference<Throwable> failure = new AtomicReference<>();
        CountDownLatch applyStarted = new CountDownLatch(1);
        CountDownLatch allowApply = new CountDownLatch(1);
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));
        Thread caller = new Thread(() -> {
            try {
                transition.execute(
                    () -> {
                        applyStarted.countDown();
                        allowApply.await();
                    },
                    () -> {},
                    () -> visible.set("candidate"),
                    () -> {},
                () -> {},
                    () -> visible.set("old"),
                    () -> {});
            } catch (Throwable error) {
                failure.set(error);
            } finally {
                interruptedAtReturn.set(Thread.currentThread().isInterrupted());
            }
        }, "runtime-io-interrupted");

        caller.start();
        assertTrue(applyStarted.await(5, TimeUnit.SECONDS));
        caller.interrupt();
        allowApply.countDown();
        caller.join(5000);

        assertEquals(false, caller.isAlive());
        assertEquals(null, failure.get());
        assertTrue(interruptedAtReturn.get());
        assertEquals("candidate", visible.get());
    }

    @Test
    void sharedPublicationGateHidesSequentialProviderSwapsFromAsyncReaders() throws Exception {
        ExecutorService primary = executor("paper-primary");
        ExecutorService caller = executor("runtime-io");
        ExecutorService reader = executor("capability-reader");
        AtomicReference<String> content = new AtomicReference<>("old-content");
        AtomicReference<String> hud = new AtomicReference<>("old-hud");
        CountDownLatch contentSwapped = new CountDownLatch(1);
        CountDownLatch allowHudSwap = new CountDownLatch(1);
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));

        Future<?> activation = caller.submit(() -> {
            transition.execute(
                () -> {},
                () -> {},
                () -> RuntimePublicationGate.publish(() -> {
                    content.set("new-content");
                    contentSwapped.countDown();
                    allowHudSwap.await();
                    hud.set("new-hud");
                }),
                () -> {},
                () -> {},
                () -> {},
                () -> {});
            return null;
        });

        assertTrue(contentSwapped.await(5, TimeUnit.SECONDS));
        Future<String> observed = reader.submit(() -> RuntimePublicationGate.read(
            () -> content.get() + ":" + hud.get()));
        assertThrows(TimeoutException.class, () -> observed.get(200, TimeUnit.MILLISECONDS));

        allowHudSwap.countDown();

        activation.get(5, TimeUnit.SECONDS);
        assertEquals("new-content:new-hud", observed.get(5, TimeUnit.SECONDS));
    }

    @Test
    void durabilityWaitDoesNotBlockThePrimaryThreadAndFailureCompensatesThere() throws Exception {
        ExecutorService primary = executor("paper-primary");
        ExecutorService caller = executor("runtime-io");
        CountDownLatch durabilityStarted = new CountDownLatch(1);
        CountDownLatch allowFailure = new CountDownLatch(1);
        AtomicReference<String> visible = new AtomicReference<>("old");
        AtomicReference<String> compensationThread = new AtomicReference<>();
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));

        Future<?> activation = caller.submit(() -> {
            transition.execute(
                () -> {},
                () -> {},
                () -> visible.set("candidate"),
                () -> {
                    durabilityStarted.countDown();
                    allowFailure.await();
                    throw new IllegalStateException("save failed");
                },
                () -> {},
                () -> {
                    compensationThread.set(Thread.currentThread().getName());
                    visible.set("old");
                },
                () -> {});
            return null;
        });

        assertTrue(durabilityStarted.await(5, TimeUnit.SECONDS));
        assertEquals("primary-free", primary.submit(() -> "primary-free").get(1, TimeUnit.SECONDS));
        allowFailure.countDown();
        ExecutionException failure = assertThrows(ExecutionException.class, () -> activation.get(5, TimeUnit.SECONDS));
        assertEquals("save failed", failure.getCause().getMessage());
        assertEquals("old", visible.get());
        assertEquals("paper-primary", compensationThread.get());
    }

    @Test
    void finalizationFailureCompensatesBeforeQueuedPrimaryAndAsyncReadersObservePartialOwnership() throws Exception {
        ExecutorService primary = executor("paper-primary");
        ExecutorService caller = executor("runtime-io");
        ExecutorService readers = executor("reader");
        AtomicReference<String> visible = new AtomicReference<>("old");
        AtomicReference<String> finalizedThread = new AtomicReference<>();
        CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(scheduler(primary));
        Future<?> activation = caller.submit(() -> {
            transition.execute(() -> {}, () -> {}, () -> {}, () -> {}, () -> {
                finalizedThread.set(Thread.currentThread().getName()); visible.set("partial");
                entered.countDown(); release.await(); throw new IllegalStateException("finalization failed");
            }, () -> visible.set("old"), () -> {});
            return null;
        });
        assertTrue(entered.await(5, TimeUnit.SECONDS));
        Future<String> primaryView = primary.submit(visible::get);
        Future<String> asyncView = readers.submit(() -> RuntimePublicationGate.read(visible::get));
        assertThrows(TimeoutException.class, () -> primaryView.get(100, TimeUnit.MILLISECONDS));
        assertThrows(TimeoutException.class, () -> asyncView.get(100, TimeUnit.MILLISECONDS));
        release.countDown();
        assertThrows(ExecutionException.class, () -> activation.get(5, TimeUnit.SECONDS));
        assertEquals("old", primaryView.get(5, TimeUnit.SECONDS));
        assertEquals("old", asyncView.get(5, TimeUnit.SECONDS));
        assertEquals("paper-primary", finalizedThread.get());
    }

    @Test
    void rejectedFinalizationSchedulingStillCompensatesEarlierPublication() throws Exception {
        ExecutorService primary = executor("paper-primary");
        AtomicReference<String> visible = new AtomicReference<>("old");
        java.util.concurrent.atomic.AtomicInteger callbacks = new java.util.concurrent.atomic.AtomicInteger();
        MainThread delegate = scheduler(primary);
        MainThread rejecting = new MainThread() {
            @Override public void execute(Runnable task) {
                if (callbacks.incrementAndGet() == 3) throw new IllegalStateException("scheduler refused finalization");
                delegate.execute(task);
            }
            @Override public Registration later(long delay, Runnable task) { return delegate.later(delay, task); }
            @Override public Registration repeating(long delay, long period, Runnable task) { return delegate.repeating(delay, period, task); }
        };
        MainThreadRuntimeAtomicTransition transition = new MainThreadRuntimeAtomicTransition(rejecting);
        assertThrows(IllegalStateException.class, () -> transition.execute(
            () -> {}, () -> {}, () -> visible.set("published"), () -> {},
            () -> visible.set("finalized"), () -> visible.set("old"), () -> {}));
        assertEquals("old", visible.get());
        assertEquals(4, callbacks.get());
    }

    private ExecutorService executor(String name) {
        ExecutorService executor = Executors.newSingleThreadExecutor(task -> new Thread(task, name));
        executors.add(executor);
        return executor;
    }

    private static MainThread scheduler(ExecutorService primary) {
        return new MainThread() {
            @Override public void execute(Runnable task) { primary.execute(task); }
            @Override public Registration later(long delayTicks, Runnable task) {
                throw new UnsupportedOperationException();
            }
            @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
                throw new UnsupportedOperationException();
            }
        };
    }
}
