package com.apeyron.theatron.plugin.extensions.publication

import com.apeyron.theatron.extensions.host.lifecycle.HostScheduler
import com.apeyron.theatron.extensions.sdk.host.RuntimeGeneration
import com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram
import com.google.gson.JsonObject
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.lang.reflect.Proxy
import java.util.UUID
import java.util.concurrent.CompletableFuture
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence

internal class PublishedGraphProgramsTest {
    private val scheduler = object : HostScheduler {
        override fun isServerThread() = true
        override fun execute(task: Runnable) = task.run()
        override fun later(ticks: Long, task: Runnable): AutoCloseable = error("No scheduling belongs to publication ownership")
    }
    private class Program : RuntimeGraphProgram {
        override var active = false
        override var closed = false
        override val occurrenceCount = 0
        var staged = false
        var callable = false
        val completion = CompletableFuture<Boolean>()
        var failStage = false
        var failActivation = false
        var failClose = false
        var closes = 0
        override fun stage() { staged = true; check(!failStage) { "Subscription failed" } }
        override fun stageForInvocation() { callable = true; staged = true; check(!failStage) }
        var effectScope: java.util.function.BooleanSupplier? = null
        override fun stageForInvocation(effectScope: java.util.function.BooleanSupplier) {
            this.effectScope = effectScope; stageForInvocation()
        }
        override fun invoke(eventNodeId: String, occurrence: EventOccurrence, journal: com.apeyron.theatron.extensions.sdk.host.InvocationJournal?) = completion
        override fun activate() { check(!closed && staged && !failActivation); active = true }
        override fun pause() { active = false }
        override fun retirePlayer(player: UUID) = Unit
        override fun close() { closes++; closed = true; active = false; completion.complete(false); check(!failClose) { "Cleanup failed" } }
    }
    private val created = mutableListOf<Program>()
    private val ids = mutableSetOf<String>()
    private var hostActive = true
    private var configure: (Program) -> Unit = {}
    private val runtime = Proxy.newProxyInstance(RuntimeGeneration::class.java.classLoader, arrayOf(RuntimeGeneration::class.java)) { _, method, args ->
        when (method.name) {
            "getActive" -> hostActive
            "prepareGraph" -> {
                val id = args!![0] as String
                check(id.matches(Regex("[a-zA-Z0-9:._-]{1,64}")) && ids.add(id))
                Program().also { configure(it); created.add(it) }
            }
            else -> error("Unexpected host call: ${method.name}")
        }
    } as RuntimeGeneration
    private val owner = PublishedGraphPrograms(scheduler)
    private fun prepare(count: Int = 1, qualify: () -> Unit = {}) = owner.prepare(
        if (count == 0) null else runtime, (0 until count).associate { "direct:component/$it" to JsonObject() }, requireQualified = qualify)
    private fun published(): Program {
        val transition = prepare(); transition.apply(); transition.finalizePublication(); transition.afterPublish()
        return created.last()
    }

    @Test fun eventEntryReadsOnlyACallableRootOfTheActivePublication() {
        val key = "module:conversation/test"
        val graph = com.google.gson.JsonParser.parseString("""{"nodes":[
            {"id":"called","entryId":"theatron:conversation.speaker-called"},{"id":"action","entryId":"theatron:gesture.play"}]}""").asJsonObject
        assertNull(owner.eventEntry(key, "called"))
        val transition = owner.prepare(runtime, mapOf(key to graph), setOf(key)) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        assertEquals("theatron:conversation.speaker-called", owner.eventEntry(key, "called"))
        assertNull(owner.eventEntry(key, "missing")); assertNull(owner.eventEntry("module:conversation/other", "called"))
        assertTrue(created.isEmpty()) // Reading a root allocates no program.
        hostActive = false
        assertNull(owner.eventEntry(key, "called"))
    }

    @Test fun cancellingOneModuleCallClosesItsOwnedProgramWithoutCancellingSiblings() {
        val transition = owner.prepare(runtime, mapOf("module:gameplay/test" to JsonObject()), setOf("module:gameplay/test")) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        val first = owner.invoke("module:gameplay/test", "called", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()
        val second = owner.invoke("module:gameplay/test", "called", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()
        assertTrue(first.cancel(false)); assertTrue(created[0].closed); assertEquals(1, created[0].closes)
        assertFalse(created[1].closed); assertFalse(second.isDone)
        created[1].completion.complete(true); assertTrue(second.join())
    }

    @Test fun completedCallEffectsLiveUntilPublicationChangesWhileCallsReleaseTheirPrograms() {
        val key = "item:interaction/test/preset"
        val transition = owner.prepare(runtime, mapOf(key to JsonObject()), setOf(key)) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        val result = owner.invoke(key, "observed", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()
        val program = created.single()
        assertTrue(program.effectScope!!.asBoolean)
        program.completion.complete(true)
        assertTrue(result.join()); assertTrue(program.closed)
        assertTrue(program.effectScope!!.asBoolean, "Completion releases the call, not its effects")
        val next = prepare(0); next.apply(); next.finalizePublication(); next.afterPublish()
        assertFalse(program.effectScope!!.asBoolean)
    }

    @Test fun laterCallFailureDoesNotRollBackAnAlreadyCommittedEffect() {
        val key = "item:interaction/test/preset"
        val transition = owner.prepare(runtime, mapOf(key to JsonObject()), setOf(key)) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        val result = owner.invoke(key, "observed", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()
        val program = created.single()
        program.completion.complete(false)
        assertFalse(result.join()); assertTrue(program.closed)
        assertTrue(program.effectScope!!.asBoolean, "A later branch failure is not effect rollback")
        val next = prepare(0); next.apply(); next.finalizePublication(); next.afterPublish()
        assertFalse(program.effectScope!!.asBoolean)
    }

    @Test fun cancelledCallAndRetiredHostEndEffectScopeWithoutRetiringSiblingEffects() {
        val key = "item:interaction/test/preset"
        val transition = owner.prepare(runtime, mapOf(key to JsonObject()), setOf(key)) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        val first = owner.invoke(key, "observed", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()
        val second = owner.invoke(key, "observed", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()
        first.cancel(false)
        assertFalse(created[0].effectScope!!.asBoolean)
        created[1].completion.complete(true); assertTrue(second.join())
        assertTrue(created[1].effectScope!!.asBoolean)
        hostActive = false
        assertFalse(created[1].effectScope!!.asBoolean)
    }

    @Test fun retainedCallsRequireQualificationAndRetireWithTheirPublication() {
        val saved = com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program("module:quest/old", JsonObject(), JsonObject(), emptyMap())
        val journal = object : com.apeyron.theatron.extensions.sdk.host.InvocationJournal {
            override fun begin(stepId: String, nodeId: String) = error("Fake program does not run steps")
            override fun complete(stepId: String, outcome: com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome.Completed,
                inputs: Map<String, com.apeyron.theatron.extensions.sdk.runtime.EntryValue>) = error("Fake program does not run steps")
        }
        val event = EventOccurrence(UUID.randomUUID(), "out", emptyMap())
        assertEquals(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED,
            owner.invokeRetained(saved, "called", event, journal).toCompletableFuture().join())
        var qualified = false
        val transition = owner.prepare(runtime, emptyMap(), qualifyRetained = { check(qualified); JsonObject() }) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        assertEquals(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.REFUSED,
            owner.invokeRetained(saved, "called", event, journal).toCompletableFuture().join())
        assertTrue(created.isEmpty())
        qualified = true
        val pending = owner.invokeRetained(saved, "called", event, journal).toCompletableFuture()
        val running = created.single(); assertTrue(running.callable); assertFalse(pending.isDone)
        val next = prepare(0); next.apply(); next.finalizePublication(); next.afterPublish()
        assertTrue(running.closed)
        assertEquals(com.apeyron.theatron.api.flow.FlowInvocationContract.Result.FAILED, pending.join())
    }

    @Test fun preparationIsInertAndOnlySuccessfulFinalizationSwitchesOwnership() {
        val old = published()
        val transition = prepare(2)
        assertEquals(1, created.size)
        transition.apply()
        assertTrue(old.active)
        assertTrue(created.drop(1).all { it.staged && !it.active })
        transition.finalizePublication()
        assertFalse(old.active); assertFalse(old.closed)
        assertTrue(created.drop(1).all { it.active })
        transition.afterPublish(); transition.afterPublish()
        assertTrue(old.closed); assertEquals(1, old.closes)
    }

    @Test fun laterParticipantFailureRestoresTheSameProgramsWithoutRecreatingSubscriptions() {
        val old = published()
        val transition = prepare(2); transition.apply(); transition.finalizePublication()
        transition.compensate(); transition.afterPublish(); transition.compensate()
        assertTrue(old.active); assertFalse(old.closed)
        assertTrue(created.drop(1).all { it.closed && it.closes == 1 })
        assertEquals(3, created.size)
    }

    @Test fun partialStagingFailureClosesEveryNewProgramAndLeavesOldGameplayActive() {
        val old = published()
        configure = { if (created.size == 2) it.failStage = true }
        val transition = prepare(3)
        assertThrows(IllegalStateException::class.java) { transition.apply() }
        transition.compensate(); transition.afterPublish()
        assertTrue(old.active); assertFalse(old.closed)
        assertEquals(3, created.size)
        assertTrue(created.drop(1).all { it.closed })
    }

    @Test fun partialActivationAndCleanupFailuresStillRestoreOldOwnershipAndCloseOtherCandidates() {
        val old = published()
        val transition = prepare(2); transition.apply()
        created.last().failActivation = true
        assertThrows(IllegalStateException::class.java) { transition.finalizePublication() }
        created.last().failClose = true
        assertThrows(IllegalStateException::class.java) { transition.compensate() }
        transition.afterPublish()
        assertTrue(old.active); assertFalse(old.closed)
        assertTrue(created.drop(1).all { it.closed })
    }

    @Test fun qualificationAndHostAreRecheckedAfterStagingBeforeSwitching() {
        val old = published()
        var available = true
        val transition = prepare { check(available) }
        transition.apply(); available = false
        assertThrows(IllegalStateException::class.java) { transition.finalizePublication() }
        transition.compensate()
        assertTrue(old.active)
        val lostHost = prepare(); lostHost.apply(); hostActive = false
        assertThrows(IllegalStateException::class.java) { lostHost.finalizePublication() }
        lostHost.compensate()
        assertTrue(created.last().closed)
    }

    @Test fun emptyPublicationCanRemoveAndRestoreOldProgramsWithoutAnInstalledHost() {
        val old = published()
        val removed = prepare(0); removed.apply(); removed.finalizePublication()
        assertFalse(old.active); assertFalse(old.closed)
        removed.compensate(); removed.afterPublish(); assertTrue(old.active)
        val finalRemoval = prepare(0); finalRemoval.apply(); finalRemoval.finalizePublication(); finalRemoval.afterPublish()
        assertTrue(old.closed)
    }

    @Test fun staleCandidateCannotOverwriteNewerPublicationAndDiscardAllocatesNothing() {
        val stale = prepare()
        val old = published()
        assertThrows(IllegalStateException::class.java) { stale.apply() }
        stale.discard(); stale.discard()
        assertEquals(1, created.size); assertTrue(old.active)
        val discarded = prepare(); discarded.discard()
        assertThrows(IllegalStateException::class.java) { discarded.apply() }
    }

    @Test fun irreversibleHostLossDuringCompensationIsReported() {
        val old = published()
        val next = prepare(); next.apply(); next.finalizePublication()
        hostActive = false; old.close()
        assertThrows(IllegalStateException::class.java) { next.compensate() }
        assertThrows(IllegalStateException::class.java) { next.compensate() }
        next.afterPublish()
        assertTrue(created.last().closed)
    }

    @Test fun staleStagedCandidateReleasesItsSubscriptionsWithoutOverwritingNewerOwnership() {
        val stale = prepare(); stale.apply()
        val abandoned = created.single()
        val active = published()
        assertThrows(IllegalStateException::class.java) { stale.finalizePublication() }
        assertThrows(IllegalStateException::class.java) { stale.compensate() }
        assertTrue(abandoned.closed); assertTrue(active.active); assertFalse(active.closed)
    }

    private fun callablePublication(): PublishedGraphPrograms.Transition {
        return owner.prepare(runtime, mapOf("module:dialogue/action" to JsonObject()), setOf("module:dialogue/action")) {}
    }
    private fun call() = owner.invoke("module:dialogue/action", "called", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture()

    @Test fun callableGraphsAllocateOnlyDuringCallsAndReleaseOnCompletion() {
        val publication = callablePublication()
        publication.apply(); publication.finalizePublication(); publication.afterPublish()
        assertTrue(created.isEmpty())
        val result = call()
        val program = created.single()
        assertTrue(program.callable && program.active)
        assertFalse(result.isDone)
        program.completion.complete(true)
        assertTrue(result.join()); assertTrue(program.closed)
        assertFalse(owner.invoke("missing", "called", EventOccurrence(UUID.randomUUID(), "out", emptyMap())).toCompletableFuture().join())
    }

    @Test fun removalCancelsInFlightCallsAndPreventsNewCalls() {
        val publication = callablePublication()
        publication.apply(); publication.finalizePublication(); publication.afterPublish()
        val result = call()
        val removal = prepare(0)
        removal.apply(); removal.finalizePublication(); removal.afterPublish()
        assertFalse(result.join()); assertTrue(created.single().closed)
        assertFalse(call().join())
    }

    @Test fun compensationRestoresCallableDefinitionsAndCancelsCandidateCalls() {
        val initial = callablePublication()
        initial.apply(); initial.finalizePublication(); initial.afterPublish()
        val replacement = callablePublication()
        replacement.apply(); replacement.finalizePublication()
        val failedCandidateCall = call()
        replacement.compensate()
        assertFalse(failedCandidateCall.join())
        val restoredCall = call()
        created.last().completion.complete(true)
        assertTrue(restoredCall.join())
    }

    @Test fun callableAdmissionIsBoundedAndFailedStagingReleasesOwnership() {
        val publication = callablePublication()
        publication.apply(); publication.finalizePublication(); publication.afterPublish()
        configure = { it.failStage = true }
        assertFalse(call().join()); assertTrue(created.single().closed)
        configure = {}
        val calls = (0 until 32).map { call() }
        assertTrue(calls.none { it.isDone })
        assertFalse(call().join())
        created.last().completion.complete(true)
        assertFalse(call().isDone)
        val removal = prepare(0)
        removal.apply(); removal.finalizePublication(); removal.afterPublish()
        assertTrue(calls.all { it.isDone })
    }

    @Test fun `graphs using a blocked extension are skipped while the rest of the publication runs`() {
        var unavailable = setOf("acme:perms.check")
        val transition = owner.prepare(runtime, mapOf("direct:perms/0" to graph("theatron:flow.join", "acme:perms.check"),
            "direct:greeting/0" to graph("theatron:flow.join"), "direct:greeting/1" to graph("theatron:text.literal")),
            unavailableEntries = { unavailable }) {}
        transition.apply()
        assertEquals(2, created.size)
        // A provider disabled between staging and the switch retires that program; the switch still happens.
        unavailable = unavailable + "theatron:text.literal"
        created[1].close()
        transition.finalizePublication(); transition.afterPublish()
        assertTrue(created[0].active)
        assertEquals(setOf("direct:perms/0", "direct:greeting/1"), owner.skippedGraphs())
        unavailable = unavailable + "theatron:flow.join"
        created[0].close()
        assertEquals(setOf("direct:perms/0", "direct:greeting/0", "direct:greeting/1"), owner.skippedGraphs())
    }

    @Test fun `the active publication says which entries its graphs use and attributes each skipped graph to them`() {
        val transition = owner.prepare(runtime, mapOf("direct:perms/0" to graph("acme:perms.check", "theatron:flow.join"),
            "direct:greeting/0" to graph("theatron:text.literal")), unavailableEntries = { setOf("acme:perms.check") }) {}
        assertFalse(owner.usesEntries(setOf("acme:perms.check")), "nothing is published yet")
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        assertTrue(owner.usesEntries(setOf("acme:perms.check")))
        assertTrue(owner.usesEntries(setOf("theatron:text.literal", "other:entry")))
        assertFalse(owner.usesEntries(setOf("acme:other")))
        assertEquals(mapOf("direct:perms/0" to setOf("acme:perms.check", "theatron:flow.join")), owner.skippedGraphEntries())
    }

    @Test fun `a staged graph retired for another reason still fails the publication`() {
        val transition = owner.prepare(runtime, mapOf("direct:greeting/0" to JsonObject()), unavailableEntries = { setOf("acme:perms.check") }) {}
        transition.apply()
        created.single().close()
        assertThrows(IllegalStateException::class.java) { transition.finalizePublication() }
    }

    private fun graph(vararg entries: String) = JsonObject().apply {
        add("nodes", com.google.gson.JsonArray().apply { entries.forEach { entry -> add(JsonObject().apply { addProperty("entryId", entry) }) } })
    }

    @Test fun `compensation restores the live publication without the programs a disabled provider retired`() {
        var unavailable = emptySet<String>()
        val live = owner.prepare(runtime, mapOf("direct:perms/0" to graph("acme:perms.check"), "direct:greeting/0" to graph("theatron:flow.join")),
            unavailableEntries = { unavailable }) {}
        live.apply(); live.finalizePublication(); live.afterPublish()
        val (greeting, perms) = created.toList()
        unavailable = setOf("acme:perms.check")
        perms.close()
        val next = owner.prepare(runtime, mapOf("direct:greeting/1" to graph("theatron:flow.join")), unavailableEntries = { unavailable }) {}
        next.apply(); next.finalizePublication()
        next.compensate()
        assertTrue(greeting.active)
        assertTrue(created.last().closed)
        assertEquals(setOf("direct:perms/0"), owner.skippedGraphs())
    }

    @Test fun `callable graphs that use a blocked extension are not callable and are listed as skipped`() {
        var unavailable = setOf("acme:perms.check")
        val transition = owner.prepare(runtime, mapOf("module:perms/check" to graph("acme:perms.check"), "module:greeting/hello" to graph("theatron:flow.join")),
            setOf("module:perms/check", "module:greeting/hello"), unavailableEntries = { unavailable }) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        assertFalse(owner.accepts("module:perms/check"))
        assertTrue(owner.accepts("module:greeting/hello"))
        unavailable = unavailable + "theatron:flow.join"
        assertFalse(owner.accepts("module:greeting/hello"))
        assertEquals(setOf("module:perms/check", "module:greeting/hello"), owner.skippedGraphs())
    }

    @Test fun `a graph call reads the unavailable entries once, however many entries the graph has`() {
        var reads = 0
        val saved = com.apeyron.theatron.api.flow.RetainedFlowInvocationContract.Program("module:quest/old", JsonObject(), JsonObject(), emptyMap())
        val journal = object : com.apeyron.theatron.extensions.sdk.host.InvocationJournal {
            override fun begin(stepId: String, nodeId: String) = error("Fake program does not run steps")
            override fun complete(stepId: String, outcome: com.apeyron.theatron.extensions.sdk.runtime.ExecutionOutcome.Completed,
                inputs: Map<String, com.apeyron.theatron.extensions.sdk.runtime.EntryValue>) = error("Fake program does not run steps")
        }
        val transition = owner.prepare(runtime, mapOf("module:perms/check" to graph("a", "b", "c", "d")), setOf("module:perms/check"),
            qualifyRetained = { graph("a", "b", "c", "d") }, unavailableEntries = { reads++; emptySet() }) {}
        transition.apply(); transition.finalizePublication(); transition.afterPublish()
        fun reads(call: () -> Unit): Int { reads = 0; call(); return reads }
        val event = EventOccurrence(UUID.randomUUID(), "out", emptyMap())
        assertEquals(1, reads { owner.accepts("module:perms/check") })
        assertEquals(1, reads { owner.invoke("module:perms/check", "a", event) })
        assertEquals(1, reads { owner.invokeRetained(saved, "a", event, journal) })
        assertEquals(1, reads { owner.skippedGraphs() })
    }
}
