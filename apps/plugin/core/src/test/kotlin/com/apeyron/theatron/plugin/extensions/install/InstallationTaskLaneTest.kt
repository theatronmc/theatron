package com.apeyron.theatron.plugin.extensions.install

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

internal class InstallationTaskLaneTest {
    @Test fun repeatedPollsDoNotQueueAndReplacementInterruptsOldConnectionWork() {
        InstallationTaskLane("installation-lane-test").use { lane ->
            val owner = Any(); val entered = CountDownLatch(1); val interrupted = CountDownLatch(1)
            val done = CountDownLatch(1); val calls = AtomicInteger()
            lane.submit(owner) {
                calls.incrementAndGet(); entered.countDown()
                try { CountDownLatch(1).await(10, TimeUnit.SECONDS) }
                catch (_: InterruptedException) { interrupted.countDown(); Thread.currentThread().interrupt() }
            }
            assertTrue(entered.await(2, TimeUnit.SECONDS))
            repeat(1000) { lane.submit(owner) { calls.incrementAndGet() } }
            lane.submit(Any()) { calls.incrementAndGet(); done.countDown() }
            assertTrue(interrupted.await(2, TimeUnit.SECONDS)); assertTrue(done.await(2, TimeUnit.SECONDS))
            assertEquals(2, calls.get())
        }
    }
    @Test fun closeInterruptsOwnedWorkAndRejectsFurtherScheduling() {
        val lane = InstallationTaskLane("installation-close-test")
        val entered = CountDownLatch(1); val stopped = CountDownLatch(1)
        lane.submit(Any()) {
            entered.countDown()
            try { CountDownLatch(1).await(10, TimeUnit.SECONDS) }
            catch (_: InterruptedException) { stopped.countDown(); Thread.currentThread().interrupt() }
        }
        assertTrue(entered.await(2, TimeUnit.SECONDS)); lane.close()
        assertTrue(stopped.await(2, TimeUnit.SECONDS))
        lane.submit(Any()) { fail<Unit>("Closed lane executed work") }
    }

    @Test fun coalescesInFlightUpdatesIntoTheLatestFollowUp() {
        InstallationTaskLane("installation-coalescing-test").use { lane ->
            val owner = Any()
            val entered = CountDownLatch(1)
            val release = CountDownLatch(1)
            val done = CountDownLatch(1)
            val sent = AtomicReference<String>()
            lane.submit(owner, coalesce = true) {
                entered.countDown()
                release.await(2, TimeUnit.SECONDS)
            }
            assertTrue(entered.await(2, TimeUnit.SECONDS))
            lane.submit(owner, coalesce = true) { sent.set("stale"); done.countDown() }
            lane.submit(owner, coalesce = true) { sent.set("latest"); done.countDown() }
            release.countDown()
            assertTrue(done.await(2, TimeUnit.SECONDS))
            assertEquals("latest", sent.get())
        }
    }
}
