package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.function.BooleanSupplier;
import static org.junit.jupiter.api.Assertions.*;

final class RuntimeActivationRetryQueueTest {
    @Test void deferredWorkWaitsForTickAndSuccessIsNotRepeated() throws Exception {
        var calls = new AtomicInteger(); var ready = new AtomicBoolean(); var errors = new CopyOnWriteArrayList<Throwable>();
        try (var io = new RuntimeIoExecutor("retry-test", 2); var queue = new RuntimeActivationRetryQueue(io, errors::add)) {
            var completion = queue.deploy(owner -> { calls.incrementAndGet(); return ready.get() ? ActivationResult.ok("Applied") : ActivationResult.deferred("Waiting"); });
            flush(io); flush(io); assertEquals(1, calls.get()); assertFalse(completion.isDone());
            queue.retry(); flush(io); assertEquals(2, calls.get());
            ready.set(true); queue.retry(); flush(io); assertEquals(3, calls.get()); assertTrue(completion.get(3, TimeUnit.SECONDS).ok());
            queue.retry(); flush(io); assertEquals(3, calls.get()); assertTrue(errors.isEmpty());
        }
    }

    @Test void latestCandidateSupersedesRunningAuthorityAndIntermediateCandidatesNeverRun() throws Exception {
        var entered = new CountDownLatch(1); var release = new CountDownLatch(1); var latest = new CountDownLatch(1);
        var owner = new AtomicReference<BooleanSupplier>(); var calls = new CopyOnWriteArrayList<String>();
        try (var io = new RuntimeIoExecutor("retry-test", 2); var queue = new RuntimeActivationRetryQueue(io, failure -> fail(failure))) {
            queue.deploy(current -> { owner.set(current); calls.add("first"); entered.countDown(); release.await(3, TimeUnit.SECONDS); return ActivationResult.failed("superseded", "Superseded"); });
            assertTrue(entered.await(3, TimeUnit.SECONDS));
            var superseded = queue.deploy(current -> { calls.add("intermediate"); return ActivationResult.ok("Unexpected"); });
            queue.deploy(current -> { calls.add("latest"); latest.countDown(); return ActivationResult.ok("Applied"); });
            assertEquals("superseded", superseded.get(3, TimeUnit.SECONDS).reasonCode());
            assertFalse(owner.get().getAsBoolean()); release.countDown();
            assertTrue(latest.await(3, TimeUnit.SECONDS)); flush(io);
            assertEquals(List.of("first", "latest"), calls);
        } finally { release.countDown(); }
    }

    @Test void failedCandidateKeepsBootRestoreAndSuccessfulCandidateRetiresIt() throws Exception {
        for (boolean success : List.of(false, true)) {
            var restores = new AtomicInteger(); var ready = new AtomicBoolean();
            try (var io = new RuntimeIoExecutor("retry-test", 2); var queue = new RuntimeActivationRetryQueue(io, failure -> fail(failure))) {
                queue.restore(owner -> { restores.incrementAndGet(); return ready.get() ? ActivationResult.ok("Restored") : ActivationResult.deferred("Waiting"); });
                flush(io);
                queue.deploy(owner -> success ? ActivationResult.ok("Applied") : ActivationResult.failed("invalid", "Invalid candidate"));
                flush(io); ready.set(true); queue.retry(); flush(io);
                assertEquals(success ? 1 : 2, restores.get());
            }
        }
    }

    @Test void identityChangeInvalidatesRunningWorkAndItsCompletionCannotDiscardNewRestoration() throws Exception {
        var entered = new CountDownLatch(1); var release = new CountDownLatch(1); var restored = new CountDownLatch(1);
        var owner = new AtomicReference<BooleanSupplier>();
        try (var io = new RuntimeIoExecutor("retry-test", 2); var queue = new RuntimeActivationRetryQueue(io, failure -> fail(failure))) {
            queue.deploy(current -> { owner.set(current); entered.countDown(); release.await(3, TimeUnit.SECONDS); return ActivationResult.ok("Old completion"); });
            assertTrue(entered.await(3, TimeUnit.SECONDS)); queue.clear(); assertFalse(owner.get().getAsBoolean());
            queue.restore(current -> { restored.countDown(); return ActivationResult.ok("New identity"); });
            release.countDown(); assertTrue(restored.await(3, TimeUnit.SECONDS)); flush(io);
            queue.close(); assertFalse(owner.get().getAsBoolean());
        } finally { release.countDown(); }
    }

    @Test void fullWorkerQueueRetainsTheLatestAttemptForTheNextTick() throws Exception {
        var entered = new CountDownLatch(1); var release = new CountDownLatch(1); var calls = new AtomicInteger();
        var applied = new CountDownLatch(1);
        try (var io = new RuntimeIoExecutor("retry-test", 1); var queue = new RuntimeActivationRetryQueue(io, failure -> fail(failure))) {
            io.submit(() -> { entered.countDown(); try { release.await(3, TimeUnit.SECONDS); } catch (InterruptedException error) { Thread.currentThread().interrupt(); } return true; }, () -> false);
            assertTrue(entered.await(3, TimeUnit.SECONDS));
            var queued = io.submit(() -> true, () -> false);
            queue.deploy(owner -> { calls.incrementAndGet(); applied.countDown(); return ActivationResult.ok("Applied"); });
            release.countDown(); assertTrue(queued.get(3, TimeUnit.SECONDS)); flush(io); assertEquals(0, calls.get());
            queue.retry(); assertTrue(applied.await(3, TimeUnit.SECONDS)); flush(io); assertEquals(1, calls.get());
        } finally { release.countDown(); }
    }

    @Test void ownedTransitionCompensatesIfAuthorityChangesBeforeAVisiblePhase() throws Exception {
        var owner = new AtomicBoolean(true); var visible = new AtomicReference<>("old"); var compensated = new AtomicInteger();
        var transition = RuntimeAtomicTransition.direct().owned(owner::get);
        assertThrows(CancellationException.class, () -> transition.execute(
            () -> visible.set("prepared"), () -> {}, () -> visible.set("candidate"),
            () -> owner.set(false), () -> fail("Finalization lost its owner"),
            () -> { visible.set("old"); compensated.incrementAndGet(); }, () -> {}));
        assertEquals("old", visible.get()); assertEquals(1, compensated.get());
    }

    private static void flush(RuntimeIoExecutor io) throws Exception {
        assertTrue(io.submit(() -> true, () -> false).get(3, TimeUnit.SECONDS));
    }
}
