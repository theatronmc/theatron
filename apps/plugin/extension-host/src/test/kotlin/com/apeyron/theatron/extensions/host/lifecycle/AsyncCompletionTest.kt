package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import java.util.UUID
import java.util.concurrent.CompletableFuture
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class AsyncCompletionTest {
    private val player = UUID.randomUUID()
    private fun fixture(limits: HostLimits = HostLimits(), action: ActionExecutor) =
        LifecycleFixture("example:message" to RegisteredEntry.Action("example:message", action), limits)
    private fun execute(f: LifecycleFixture, outcomes: MutableList<ExecutionOutcome>): AutoCloseable =
        f.host.execute("example:message", "async", player, JsonObject(),
            mapOf("example:welcome_text" to EntryValue.StringValue("Hello")), outcomes::add)

    @Test fun workerCompletionResumesOnlyThroughTheServerScheduler() {
        val source = CompletableFuture<String>()
        val outcomes = mutableListOf<ExecutionOutcome>()
        val resumed = mutableListOf<Pair<String, Thread>>()
        val serverThread = Thread.currentThread()
        val f = fixture { context ->
            resumed.add(context.awaitCompletion(source) to Thread.currentThread())
            ExecutionOutcome.Completed("out")
        }
        execute(f, outcomes)
        assertTrue(resumed.isEmpty())
        Thread { source.complete("committed") }.apply { start(); join() }
        assertTrue(resumed.isEmpty())
        f.scheduler.advance()
        assertEquals(listOf("committed" to serverThread), resumed)
        assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
        assertEquals(0, f.host.instanceCount)
        assertEquals(0, f.scheduler.pending)
        f.host.close()
    }

    @Test fun alreadyCompletedAndExceptionalSourcesHaveDeterministicCleanup() {
        for (failed in listOf(false, true)) {
            val source = if (failed) CompletableFuture.failedFuture<String>(IllegalStateException("storage refused"))
                else CompletableFuture.completedFuture("saved")
            val outcomes = mutableListOf<ExecutionOutcome>()
            val f = fixture { context -> context.awaitCompletion(source); ExecutionOutcome.Completed("out") }
            execute(f, outcomes)
            f.scheduler.advance()
            if (failed) assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            else assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
            assertEquals(0, f.host.instanceCount)
            assertEquals(0, f.scheduler.pending)
            f.host.close()
        }
    }

    @Test fun retirementFencesQueuedCompletionWithoutCancellingAnAcceptedModuleOperation() {
        for (retirement in listOf("handle", "player", "provider", "generation")) {
            val source = CompletableFuture<String>()
            val outcomes = mutableListOf<ExecutionOutcome>()
            var resumed = false
            val f = fixture { context -> context.awaitCompletion(source); resumed = true; ExecutionOutcome.Completed("out") }
            val handle = execute(f, outcomes)
            Thread { source.complete("committed") }.apply { start(); join() }
            when (retirement) {
                "handle" -> handle.close()
                "player" -> f.host.retirePlayer(player)
                "provider" -> f.bindings.revoke("theatron:flow")
                else -> f.host.close()
            }
            f.scheduler.advance(2)
            assertFalse(resumed, retirement)
            assertTrue(outcomes.isEmpty(), retirement)
            assertFalse(source.isCancelled)
            assertEquals(0, f.host.instanceCount)
            assertEquals(0, f.scheduler.pending)
            f.host.close()
        }
    }

    @Test fun deadlineDetachesAnUnfinishedSourceAndLateCommitCannotResumeTheGraph() {
        val source = CompletableFuture<String>()
        val outcomes = mutableListOf<ExecutionOutcome>()
        var resumed = false
        val f = fixture(HostLimits(actionDeadlineTicks = 3)) { context ->
            context.awaitCompletion(source); resumed = true; ExecutionOutcome.Completed("out")
        }
        execute(f, outcomes)
        f.scheduler.advance(4)
        assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        assertFalse(source.isDone, "a timeout must not claim to roll back the module operation")
        assertEquals(0, f.host.pendingJobs)
        assertEquals(0, f.scheduler.pending)
        source.complete("committed after caller retired")
        assertEquals(0, f.scheduler.pending, "late completion must not retain or schedule a retired execution")
        f.scheduler.advance()
        assertFalse(resumed)
        assertEquals(1, outcomes.size)
        f.host.close()
    }
}
