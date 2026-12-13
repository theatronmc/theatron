package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

class GenerationHostTest {
    private val player = UUID.randomUUID()
    private val actionValues = mapOf("example:welcome_text" to EntryValue.StringValue("Welcome!"))
    private fun config() = JsonObject().apply { addProperty("message", "Your adventure begins") }
    private fun action(executor: ActionExecutor) = "example:message" to RegisteredEntry.Action("example:message", executor)

    @Test fun `real example runs bounded event condition value action sequence`() {
        val fixture = LifecycleFixture()
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { event ->
            if (fixture.host.condition("example:named_player", event.playerId, JsonObject(), event.values)) {
                val welcome = fixture.host.value("example:welcome_text", event.playerId, JsonObject(), event.values)
                fixture.host.execute("example:message", "message", event.playerId, JsonObject(), mapOf("example:welcome_text" to welcome), outcomes::add)
            }
        }
        fixture.emit(player)
        assertTrue(fixture.messages.isEmpty())
        fixture.scheduler.advance()
        assertEquals(listOf("Welcome, Jason!"), fixture.messages)
        assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
        assertEquals(0, fixture.host.instanceCount)
        fixture.host.close()
        assertTrue(fixture.listeners.isEmpty())
        assertEquals(0, fixture.scheduler.pending)
    }
    @Test fun `behavior finishes and closes auto-owned module resource exactly once`() {
        val fixture = LifecycleFixture()
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:display", "display", player, config(), emptyMap(), outcomes::add)
        assertEquals(setOf(player), fixture.displays)
        assertEquals(1, fixture.host.instanceCount)
        fixture.scheduler.advance(100)
        assertEquals(1, fixture.displayCloses)
        assertEquals(listOf(ExecutionOutcome.Completed("finished")), outcomes)
        assertEquals(0, fixture.host.ownedResources)
        fixture.host.close()
        assertEquals(1, fixture.displayCloses)
    }
    @Test fun `quit cancels jobs resources timers and late success`() {
        val fixture = LifecycleFixture()
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:display", "display", player, config(), emptyMap(), outcomes::add)
        fixture.host.retirePlayer(player)
        fixture.host.retirePlayer(player)
        fixture.scheduler.advance(101)
        assertEquals(1, fixture.displayCloses)
        assertTrue(outcomes.isEmpty())
        assertEquals(0, fixture.host.instanceCount)
        assertEquals(0, fixture.host.pendingJobs)
        assertEquals(0, fixture.scheduler.pending)
        fixture.host.close()
    }
    @Test fun `required module loss retires generation subscriptions and instances`() {
        val fixture = LifecycleFixture()
        fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { }
        fixture.host.execute("example:display", "display", player, config(), emptyMap()) { fail("Retired generation cannot complete") }
        fixture.bindings.revoke("theatron:audience")
        assertFalse(fixture.host.active)
        assertTrue(fixture.listeners.isEmpty())
        assertTrue(fixture.displays.isEmpty())
        assertEquals(0, fixture.host.pendingJobs)
        assertEquals(0, fixture.scheduler.pending)
        assertTrue(fixture.diagnostics.any { it.code == "generation.module-lost" })
    }
    @Test fun `retiring an extension ends its work while the generation stays active`() {
        val fixture = LifecycleFixture()
        fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { }
        fixture.host.execute("example:display", "display", player, config(), emptyMap()) { fail("Retired extension cannot complete") }
        fixture.host.retireExtensions(setOf(fixture.artifact.id))
        assertTrue(fixture.host.active)
        assertTrue(fixture.listeners.isEmpty())
        assertTrue(fixture.displays.isEmpty())
        assertEquals(0, fixture.host.subscriptionCount)
        assertEquals(0, fixture.host.instanceCount)
        assertThrows(IllegalStateException::class.java) { fixture.host.subscribe("example:arrival", "again", JsonObject()) { } }
        fixture.host.close()
    }
    @Test fun `replacing an extension keeps the generation and binds its entries to the new code`() {
        val fixture = LifecycleFixture()
        val id = fixture.artifact.id
        fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { }
        val again = com.apeyron.theatron.extensions.host.ExtensionLoader.load(listOf(fixture.artifact), fixture.bindings.available()).single()
        assertThrows(IllegalArgumentException::class.java) { fixture.host.replaceExtensions(emptySet(), listOf(again)) }
        assertEquals(1, fixture.host.subscriptionCount, "a refused replacement changes nothing")
        fixture.host.replaceExtensions(setOf(id), listOf(again))
        assertTrue(fixture.host.active)
        assertEquals(0, fixture.host.subscriptionCount)
        fixture.host.subscribe("example:arrival", "again", JsonObject()) { }
        assertEquals(1, fixture.host.subscriptionCount)
        fixture.host.replaceExtensions(setOf(id), emptyList())
        assertThrows(IllegalStateException::class.java) { fixture.host.subscribe("example:arrival", "gone", JsonObject()) { } }
        fixture.host.close()
    }
    @Test fun `a refused check leaves the generation as it was and an accepted one predicts the replacement`() {
        val fixture = LifecycleFixture()
        val id = fixture.artifact.id
        fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { }
        val again = com.apeyron.theatron.extensions.host.ExtensionLoader.load(listOf(fixture.artifact), fixture.bindings.available()).single()
        assertThrows(IllegalArgumentException::class.java) { fixture.host.checkReplacement(emptySet(), listOf(again)) }
        fixture.host.checkReplacement(setOf(id), listOf(again))
        assertEquals(1, fixture.host.subscriptionCount, "checking never retires anything")
        fixture.bindings.revoke("theatron:audience")
        assertFalse(fixture.host.active)
        assertThrows(IllegalStateException::class.java) { fixture.host.checkReplacement(setOf(id), listOf(again)) }
    }
    @Test fun `retained contract and uncancellable late completion cannot revive a generation`() {
        lateinit var continuation: Continuation<Unit>
        lateinit var borrowed: FlowExtensionContract
        val fixture = LifecycleFixture(action { context ->
            borrowed = context.contracts.require(ContractKey("theatron:flow", "1.0.0", FlowExtensionContract::class.java))
            suspendCoroutine<Unit> { continuation = it }
            ExecutionOutcome.Completed("out")
        })
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:message", "message", player, JsonObject(), actionValues, outcomes::add)
        fixture.host.close()
        assertThrows(IllegalStateException::class.java) { borrowed.message(player, "Too late") }
        assertEquals(1, fixture.host.pendingJobs)
        Thread { continuation.resume(Unit) }.apply { start(); join() }
        fixture.scheduler.advance()
        assertTrue(outcomes.isEmpty())
        assertTrue(fixture.messages.isEmpty())
        assertEquals(0, fixture.host.pendingJobs)
    }
    @Test fun `action exception produces one attributable failure and never success`() {
        val fixture = LifecycleFixture(action { throw IllegalStateException("action broke") })
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:message", "message", player, JsonObject(), actionValues, outcomes::add)
        assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        val failure = fixture.diagnostics.single { it.code == "execution.failed" }
        assertEquals("example:welcome", failure.extensionId)
        assertEquals("example:message", failure.entryId)
        assertEquals(0, fixture.host.instanceCount)
        assertEquals(0, fixture.scheduler.pending)
        fixture.host.close()
    }
    @Test fun `action deadline cancels delay and produces only failure`() {
        val fixture = LifecycleFixture(action { context -> context.pauseTicks(1000); ExecutionOutcome.Completed("out") }, HostLimits(actionDeadlineTicks = 20))
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:message", "message", player, JsonObject(), actionValues, outcomes::add)
        fixture.scheduler.advance(20)
        assertEquals("execution.timeout", (outcomes.single() as ExecutionOutcome.Failed).code)
        assertEquals(0, fixture.host.pendingJobs)
        assertEquals(0, fixture.scheduler.pending)
        fixture.host.close()
    }
    @Test fun `instance quota recovers after retirement without acquiring a second resource`() {
        val fixture = LifecycleFixture(limits = HostLimits(maxInstances = 1, maxPlayerInstances = 1))
        fixture.host.execute("example:display", "one", player, config(), emptyMap()) { }
        assertThrows(IllegalArgumentException::class.java) {
            fixture.host.execute("example:display", "two", UUID.randomUUID(), config(), emptyMap()) { }
        }
        assertEquals(1, fixture.displays.size)
        fixture.host.retirePlayer(player)
        fixture.host.execute("example:display", "new", player, config(), emptyMap()) { }
        fixture.host.close()
        assertEquals(2, fixture.displayCloses)
    }
    @Test fun `cleanup continues in reverse order and reports a broken resource`() {
        val closed = mutableListOf<Int>()
        val fixture = LifecycleFixture(action { context ->
            context.own(AutoCloseable { closed.add(1) })
            context.own(AutoCloseable { closed.add(2); error("broken cleanup") })
            context.own(AutoCloseable { closed.add(3) })
            ExecutionOutcome.Completed("out")
        })
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:message", "message", player, JsonObject(), actionValues, outcomes::add)
        assertEquals(listOf(3, 2, 1), closed)
        assertTrue(fixture.diagnostics.any { it.code == "resource.cleanup-failed" })
        assertEquals("resource.cleanup-failed", (outcomes.single() as ExecutionOutcome.Failed).code)
        fixture.host.close()
    }
    @Test fun `event queue and per-tick budget hold under a burst and quit removes queued work`() {
        val fixture = LifecycleFixture(limits = HostLimits(maxQueuedEvents = 2, maxEventsPerTick = 1))
        var received = 0
        fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { received++ }
        repeat(3) { fixture.emit(player) }
        assertEquals(2, fixture.host.queuedEvents)
        assertEquals(1, fixture.diagnostics.count { it.code == "event.queue-limit" })
        fixture.scheduler.advance()
        assertEquals(1, received)
        fixture.host.retirePlayer(player)
        fixture.scheduler.advance()
        assertEquals(1, received)
        assertEquals(0, fixture.scheduler.pending)
        fixture.host.close()
    }
    @Test fun `configuration and typed context fail before gameplay is invoked`() {
        val fixture = LifecycleFixture()
        assertThrows(IllegalArgumentException::class.java) {
            fixture.host.execute("example:message", "message", player, JsonObject(), mapOf("example:welcome_text" to EntryValue.BooleanValue(true))) { }
        }
        assertThrows(IllegalArgumentException::class.java) { fixture.host.execute("example:display", "display", player, JsonObject(), emptyMap()) { } }
        assertTrue(fixture.messages.isEmpty())
        assertTrue(fixture.displays.isEmpty())
        fixture.host.close()
    }
    @Test fun `failed event subscription cleans resources borrowed before the failure`() {
        val executor = RegisteredEntry.Event("example:arrival") { context, _ ->
            context.contracts.require(ContractKey("theatron:flow", "1.0.0", FlowExtensionContract::class.java)).onJoin { _, _ -> }
            error("bind failed")
        }
        val fixture = LifecycleFixture("example:arrival" to executor)
        assertThrows(IllegalStateException::class.java) { fixture.host.subscribe("example:arrival", "trigger", JsonObject()) { } }
        assertTrue(fixture.listeners.isEmpty())
        assertEquals(0, fixture.host.subscriptionCount)
        fixture.host.close()
    }
    @Test fun `retired uncancellable work keeps its quota until it really finishes`() {
        lateinit var continuation: Continuation<Unit>
        val fixture = LifecycleFixture(action {
            suspendCoroutine<Unit> { continuation = it }
            ExecutionOutcome.Completed("out")
        }, HostLimits(maxInstances = 1, maxPlayerInstances = 1))
        fixture.host.execute("example:message", "old", player, JsonObject(), actionValues) { }
        fixture.host.retirePlayer(player)
        assertEquals(0, fixture.host.instanceCount)
        assertEquals(1, fixture.host.pendingJobs)
        assertThrows(IllegalArgumentException::class.java) {
            fixture.host.execute("example:message", "new", player, JsonObject(), actionValues) { }
        }
        continuation.resume(Unit)
        assertEquals(0, fixture.host.pendingJobs)
        fixture.host.execute("example:message", "new", player, JsonObject(), actionValues) { }
        fixture.host.close()
        continuation.resume(Unit)
        assertEquals(0, fixture.host.pendingJobs)
    }
    @Test fun `resource budget closes the rejected resource and already owned resources`() {
        var closed = 0
        val fixture = LifecycleFixture(action { context ->
            repeat(3) { context.own(AutoCloseable { closed++ }) }
            ExecutionOutcome.Completed("out")
        }, HostLimits(maxResourcesPerInstance = 2))
        val outcomes = mutableListOf<ExecutionOutcome>()
        fixture.host.execute("example:message", "message", player, JsonObject(), actionValues, outcomes::add)
        // Deadline uses one slot; first user resource is owned, second is rejected and closed.
        assertEquals(2, closed)
        assertTrue(outcomes.single() is ExecutionOutcome.Failed)
        assertEquals(0, fixture.host.ownedResources)
        assertEquals(0, fixture.scheduler.pending)
        fixture.host.close()
    }
    @Test fun `value type mismatch is attributable and never reaches the action`() {
        val fixture = LifecycleFixture("example:welcome_text" to RegisteredEntry.Value("example:welcome_text") { EntryValue.BooleanValue(true) })
        assertThrows(IllegalStateException::class.java) {
            fixture.host.value("example:welcome_text", player, JsonObject(), mapOf("example:player_name" to EntryValue.StringValue("Jason")))
        }
        assertEquals("evaluation.failed", fixture.diagnostics.single().code)
        assertTrue(fixture.messages.isEmpty())
        fixture.host.close()
    }

    @Test fun `borrowed contracts reject off-thread gameplay calls`() {
        lateinit var borrowed: FlowExtensionContract
        val fixture = LifecycleFixture(action { context ->
            borrowed = context.contracts.require(ContractKey("theatron:flow", "1.0.0", FlowExtensionContract::class.java))
            context.pauseTicks(20)
            ExecutionOutcome.Completed("out")
        })
        fixture.host.execute("example:message", "message", player, JsonObject(), actionValues) { }
        val thrown = java.util.concurrent.atomic.AtomicReference<Throwable>()
        Thread { try { borrowed.message(player, "Wrong thread") } catch (failure: Throwable) { thrown.set(failure) } }.apply { start(); join() }
        assertTrue(thrown.get() is IllegalStateException)
        assertTrue(fixture.messages.isEmpty())
        fixture.host.close()
    }
    @Test fun `retired owner closes a late resource once even when ownership is repeated`() {
        val scheduler = TestScheduler()
        var closed = 0
        val owner = ResourceOwner(scheduler, { throw AssertionError(it) })
        owner.close()
        val late = AutoCloseable { closed++ }
        owner.own(late)
        owner.own(late)
        assertEquals(1, closed)
    }

}
