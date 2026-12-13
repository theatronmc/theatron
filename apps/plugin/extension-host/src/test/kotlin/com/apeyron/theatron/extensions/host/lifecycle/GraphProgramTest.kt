package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

class GraphProgramTest {
    private val player = UUID.randomUUID()
    private fun plan(fixture: LifecycleFixture) : JsonObject {
        val result = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","message"],"nodes":[
          {"id":"arrival","entryId":"example:arrival","revision":1,"configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
          {"id":"message","entryId":"example:message","revision":1,"configuration":{},"execution":[],"inputs":[{"context":"example:welcome_text","node":"welcome","output":"result"}]},
          {"id":"welcome","entryId":"example:welcome_text","revision":1,"configuration":{},"execution":[],"inputs":[]}
        ]} """).asJsonObject
        for (node in result.getAsJsonArray("nodes")) node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(fixture.descriptors.getValue(node.asJsonObject["entryId"].asString)))
        return result
    }
    private fun node(plan: JsonObject, id: String) = plan.getAsJsonArray("nodes").first { it.asJsonObject["id"].asString == id }.asJsonObject
    private fun execution(plan: JsonObject, from: String, to: String, output: String = "out") {
        node(plan, from).getAsJsonArray("execution").add(JsonParser.parseString("""{"output":"$output","node":"$to","input":"in"}"""))
    }
    private fun second(plan: JsonObject, id: String = "second") {
        plan.getAsJsonArray("nodes").add(node(plan, "message").deepCopy().apply { addProperty("id", id) })
        plan.getAsJsonArray("executionOrder").add(id)
    }
    private fun occurrence() = EventOccurrence(player, "out", mapOf("example:player_name" to EntryValue.StringValue("Jason")))
    @Test fun `a publication can stage a replacement at the event subscription limit`() {
        val fixture = LifecycleFixture(manifestPatch = { manifest ->
            manifest.getAsJsonArray("entries").first { it.asJsonObject["id"].asString == "example:arrival" }
                .asJsonObject.getAsJsonObject("lifecycle").addProperty("maxInstances", 1)
        })
        val previous = fixture.host.prepareGraph("previous", plan(fixture))
        previous.stage()
        previous.activate()
        val next = fixture.host.prepareGraph("next", plan(fixture))
        next.stage()
        assertThrows(IllegalArgumentException::class.java) { next.activate() }
        previous.pause()
        next.activate()
        previous.close()
        assertEquals(1, fixture.host.subscriptionCount)
        next.close()
        fixture.host.close()
    }

    @Test fun `published effect scope survives disposable calls but retires with publication`() {
        var publicationActive = true
        var captured: java.util.function.BooleanSupplier? = null
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            captured = EffectInvocation.captureScope()
            ExecutionOutcome.Completed("out")
        })
        val program = fixture.host.prepareGraph("disposable", plan(fixture))
        program.stageForInvocation { publicationActive }; program.activate()
        val result = program.invoke("arrival", occurrence()).toCompletableFuture()
        fixture.scheduler.advance(5)
        assertTrue(result.join())
        program.close()
        assertEquals(0, fixture.host.instanceCount)
        assertTrue(captured!!.asBoolean, "Closing a completed call must not retire a projectile, bleed or charge")
        publicationActive = false
        assertFalse(captured!!.asBoolean)
        fixture.host.close()
    }

    @Test fun `server occurrences keep null attribution and survive unrelated player retirement`() {
        var calls = 0
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") { context ->
            assertNull(context.playerId); context.pauseTicks(20); calls++; ExecutionOutcome.Completed("out")
        }, manifestPatch = { manifest -> manifest.getAsJsonArray("entries").forEach {
            it.asJsonObject.add("scopes", JsonParser.parseString("[\"player\",\"server\"]"))
        } })
        val graph = plan(fixture).apply { addProperty("scope", "server") }
        val program = fixture.host.prepareGraph("server", graph); program.stageForInvocation(); program.activate()
        val result = program.invoke("arrival", EventOccurrence(null, "out", mapOf("example:player_name" to EntryValue.StringValue("Server event")))).toCompletableFuture()
        fixture.scheduler.advance(5); fixture.host.retirePlayer(player); fixture.scheduler.advance(30)
        assertTrue(result.join()); assertEquals(1, calls); assertEquals(0, program.occurrenceCount)
        val playerOnly = fixture.host.prepareGraph("player-only", plan(fixture)); playerOnly.stageForInvocation(); playerOnly.activate()
        assertFalse(playerOnly.invoke("arrival", EventOccurrence(null, "out", mapOf("example:player_name" to EntryValue.StringValue("Server event")))).toCompletableFuture().join())
        assertEquals(1, calls); playerOnly.close(); program.close(); fixture.host.close()
    }

    @Test fun `server program keeps attributed work alive when its player disconnects`() {
        var calls = 0
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") { context ->
            assertEquals(player, context.playerId); context.pauseTicks(20); calls++; ExecutionOutcome.Completed("out")
        })
        val graph = plan(fixture).apply { addProperty("scope", "server") }
        val program = fixture.host.prepareGraph("attributed-server", graph); program.stageForInvocation(); program.activate()
        val result = program.invoke("arrival", occurrence()).toCompletableFuture()
        fixture.scheduler.advance(5); fixture.host.retirePlayer(player); fixture.scheduler.advance(30)
        assertTrue(result.join()); assertEquals(1, calls); assertEquals(0, fixture.host.instanceCount)
        program.close(); fixture.host.close()
    }

    @Test fun `failed action stops its successors but allows independent branches to finish`() {
        var calls = 0
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            if (++calls == 1) ExecutionOutcome.Failed("test.rejected", "First branch rejected") else ExecutionOutcome.Completed("out")
        })
        val graph = plan(fixture); second(graph); execution(graph, "arrival", "second")
        val program = fixture.host.prepareGraph("branches", graph); program.stageForInvocation(); program.activate()
        val result = program.invoke("arrival", occurrence()).toCompletableFuture(); fixture.scheduler.advance(10)
        assertFalse(result.join()); assertEquals(2, calls); assertEquals(0, program.occurrenceCount)
        program.close(); fixture.host.close()
    }

    @Test fun `declined reward stops only its branch without evaluating its inputs`() {
        var reads = 0
        val fixture = LifecycleFixture("example:welcome_text" to RegisteredEntry.Value("example:welcome_text") { EntryValue.StringValue("read${++reads}") })
        val graph = plan(fixture); second(graph); execution(graph, "arrival", "second")
        val committed = mutableListOf<String>()
        val journal = object : InvocationJournal {
            override fun begin(stepId: String, nodeId: String) = java.util.concurrent.CompletableFuture.completedFuture<InvocationJournal.Admission>(
                if (nodeId == "message") InvocationJournal.Admission.StopBranch else InvocationJournal.Admission.Execute)
            override fun complete(stepId: String, outcome: ExecutionOutcome.Completed, inputs: Map<String, EntryValue>): java.util.concurrent.CompletionStage<Boolean> {
                committed.add(stepId); return java.util.concurrent.CompletableFuture.completedFuture(true)
            }
        }
        val program = fixture.host.prepareGraph("policy", graph); program.stageForInvocation(); program.activate()
        val result = program.invoke("arrival", occurrence(), journal).toCompletableFuture(); fixture.scheduler.advance(10)
        assertTrue(result.join()); assertEquals(1, reads); assertEquals(listOf("read1"), fixture.messages); assertEquals(1, committed.size)
        program.close(); fixture.host.close()
    }

    @Test fun `recorded execution waits for durable outcome and resumes without repeating completed effects or reads`() {
        var reads = 0
        val fixture = LifecycleFixture("example:welcome_text" to RegisteredEntry.Value("example:welcome_text") {
            EntryValue.StringValue("read${++reads}")
        })
        val input = plan(fixture); second(input); execution(input, "message", "second")
        val committed = mutableMapOf<String, InvocationJournal.Admission.Replay>()
        val admissions = mutableMapOf<String, String>()
        val firstCommit = java.util.concurrent.CompletableFuture<Boolean>()
        var interrupted = true
        val journal = object : InvocationJournal {
            override fun begin(stepId: String, nodeId: String): java.util.concurrent.CompletionStage<InvocationJournal.Admission> {
                assertTrue(stepId.matches(Regex("[0-9a-f]{64}")))
                assertEquals(nodeId, admissions.getOrPut(stepId) { nodeId })
                return java.util.concurrent.CompletableFuture.completedFuture(committed[stepId]
                    ?: if (nodeId == "second" && interrupted) InvocationJournal.Admission.Refuse else InvocationJournal.Admission.Execute)
            }
            override fun complete(stepId: String, outcome: ExecutionOutcome.Completed, inputs: Map<String, EntryValue>): java.util.concurrent.CompletionStage<Boolean> {
                committed[stepId] = InvocationJournal.Admission.Replay(outcome, inputs)
                return if (admissions[stepId] == "message") firstCommit else java.util.concurrent.CompletableFuture.completedFuture(true)
            }
        }
        val first = fixture.host.prepareGraph("first", input); first.stageForInvocation(); first.activate()
        val result = first.invoke("arrival", occurrence(), journal).toCompletableFuture()
        fixture.scheduler.advance(10)
        assertEquals(listOf("read1"), fixture.messages); assertEquals(1, admissions.size)
        assertFalse(result.isDone, "successors must wait for persistence")
        firstCommit.complete(true); fixture.scheduler.advance(10)
        assertFalse(result.join()); first.close()
        interrupted = false
        val restored = fixture.host.prepareGraph("restored", input); restored.stageForInvocation(); restored.activate()
        val resumed = restored.invoke("arrival", occurrence(), journal).toCompletableFuture()
        fixture.scheduler.advance(10)
        assertTrue(resumed.join()); assertEquals(listOf("read1", "read2"), fixture.messages)
        assertEquals(2, reads, "completed inputs are restored, not reevaluated")
        assertEquals(2, admissions.size, "step identities survive a new runtime program instance")
        fixture.host.close()
    }
    @Test fun `recorded execution fails closed on storage failure and ignores completion after retirement`() {
        for (retire in listOf(false, true)) {
            val fixture = LifecycleFixture(); val input = plan(fixture); second(input); execution(input, "message", "second")
            val saved = java.util.concurrent.CompletableFuture<Boolean>()
            val journal = object : InvocationJournal {
                override fun begin(stepId: String, nodeId: String) = java.util.concurrent.CompletableFuture.completedFuture<InvocationJournal.Admission>(InvocationJournal.Admission.Execute)
                override fun complete(stepId: String, outcome: ExecutionOutcome.Completed, inputs: Map<String, EntryValue>) = saved
            }
            val program = fixture.host.prepareGraph("storage", input); program.stageForInvocation(); program.activate()
            val result = program.invoke("arrival", occurrence(), journal).toCompletableFuture()
            fixture.scheduler.advance(10); assertEquals(1, fixture.messages.size)
            if (retire) program.close()
            saved.complete(retire); fixture.scheduler.advance(10)
            assertFalse(result.join()); assertEquals(1, fixture.messages.size)
            assertEquals(0, program.occurrenceCount); fixture.host.close()
        }
    }
    @Test fun `module invocation has no live subscription and acknowledges all suspended branches`() {
        lateinit var resume: Continuation<Unit>
        var calls = 0
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            calls++; if (calls == 2) suspendCoroutine<Unit> { resume = it }; ExecutionOutcome.Completed("out")
        })
        val input = plan(fixture); second(input); execution(input, "arrival", "second")
        val program = fixture.host.prepareGraph("saved", input)
        program.stageForInvocation(); program.activate()
        assertTrue(fixture.listeners.isEmpty())
        val result = program.invoke("arrival", occurrence()).toCompletableFuture()
        assertFalse(result.isDone); fixture.scheduler.advance(5)
        assertEquals(2, calls); assertFalse(result.isDone)
        resume.resume(Unit); fixture.scheduler.advance(5)
        assertTrue(result.join()); assertEquals(0, program.occurrenceCount)
        fixture.host.close()
    }
    @Test fun `module invocation refuses wrong roots invalid payloads and live programs`() {
        val fixture = LifecycleFixture(); val program = fixture.host.prepareGraph("saved", plan(fixture))
        assertFalse(program.invoke("arrival", occurrence()).toCompletableFuture().join())
        program.stageForInvocation(); program.activate()
        assertFalse(program.invoke("missing", occurrence()).toCompletableFuture().join())
        assertFalse(program.invoke("message", occurrence()).toCompletableFuture().join())
        assertFalse(program.invoke("arrival", EventOccurrence(player, "out", emptyMap())).toCompletableFuture().join())
        assertFalse(program.invoke("arrival", EventOccurrence(player, "missing", occurrence().values)).toCompletableFuture().join())
        assertEquals(0, program.occurrenceCount); assertTrue(fixture.messages.isEmpty())
        program.pause(); assertFalse(program.invoke("arrival", occurrence()).toCompletableFuture().join())
        val live = fixture.host.prepareGraph("live", plan(fixture)); live.stage(); live.activate()
        assertFalse(live.invoke("arrival", occurrence()).toCompletableFuture().join()); fixture.host.close()
    }
    @Test fun `module invocation reports failure cancellation and budget refusal without late success`() {
        for (reason in listOf("action", "quit", "close", "generation", "budget")) {
            lateinit var resume: Continuation<Unit>
            val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
                if (reason == "action") ExecutionOutcome.Failed("declined", "declined")
                else { suspendCoroutine<Unit> { resume = it }; ExecutionOutcome.Completed("out") }
            }, limits = HostLimits(maxGraphOccurrences = 1, maxPlayerGraphOccurrences = 1))
            val program = fixture.host.prepareGraph("saved", plan(fixture)); program.stageForInvocation(); program.activate()
            val result = program.invoke("arrival", occurrence()).toCompletableFuture()
            fixture.scheduler.advance(5)
            when (reason) {
                "quit" -> fixture.host.retirePlayer(player)
                "close" -> program.close()
                "generation" -> fixture.host.close()
                "budget" -> {
                    assertFalse(program.invoke("arrival", occurrence()).toCompletableFuture().join())
                    assertFalse(result.isDone); program.close()
                }
            }
            assertFalse(result.join()); assertEquals(0, program.occurrenceCount)
            if (reason != "action") { resume.resume(Unit); fixture.scheduler.advance(5); assertFalse(result.join()) }
            fixture.host.close()
        }
    }
    @Test fun `prepare is inert stage gates occurrence time and activation executes detached plan`() {
        val fixture = LifecycleFixture(); val input = plan(fixture)
        val program = fixture.host.prepareGraph("story", input)
        assertTrue(fixture.listeners.isEmpty()); assertFalse(program.active)
        node(input, "message").addProperty("entryId", "example:changed")
        program.stage(); fixture.emit(player)
        // An event emitted while staged must not become live merely because delivery happens later.
        program.activate(); fixture.scheduler.advance(5)
        assertTrue(fixture.messages.isEmpty())
        fixture.emit(player); fixture.scheduler.advance(5)
        assertEquals(listOf("Welcome, Jason!"), fixture.messages)
        assertEquals(0, program.occurrenceCount)
        program.close(); fixture.host.close()
        assertTrue(fixture.listeners.isEmpty()); assertEquals(0, fixture.scheduler.pending)
    }
    @Test fun `synchronous chains evaluate once per consumer and release ownership`() {
        var evaluations = 0
        val fixture = LifecycleFixture("example:welcome_text" to RegisteredEntry.Value("example:welcome_text") { evaluations++; EntryValue.StringValue("value$evaluations") })
        val input = plan(fixture); second(input); execution(input, "message", "second")
        val program = fixture.host.prepareGraph("chain", input); program.stage(); program.activate()
        fixture.emit(player); fixture.scheduler.advance(10)
        assertEquals(listOf("value1", "value2"), fixture.messages)
        assertEquals(0, program.occurrenceCount); assertEquals(0, fixture.host.instanceCount)
        assertEquals(0, fixture.scheduler.pending); fixture.host.close(); assertTrue(program.closed)
    }
    @Test fun `explicit domain output routes and null termination never imply default continuation`() {
        for (output in listOf("error", null)) {
            var calls = 0
            val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") { calls++; ExecutionOutcome.Completed(output) })
            val input = plan(fixture); second(input); execution(input, "message", "second", "error")
            val program = fixture.host.prepareGraph("branches", input); program.stage(); program.activate()
            fixture.emit(player); fixture.scheduler.advance(10)
            assertEquals(if (output == "error") 2 else 1, calls)
            assertEquals(0, program.occurrenceCount); fixture.host.close()
        }
    }
    @Test fun `failed outcomes stop occurrence without running downstream`() {
        var calls = 0
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") { calls++; ExecutionOutcome.Failed("failure", "declined") })
        val input = plan(fixture); second(input); execution(input, "message", "second")
        val program = fixture.host.prepareGraph("failure", input); program.stage(); program.activate()
        fixture.emit(player); fixture.scheduler.advance(10)
        assertEquals(1, calls); assertEquals(0, program.occurrenceCount)
        assertTrue(fixture.diagnostics.any { it.code == "graph.execution-failed" })
        assertTrue(fixture.diagnostics.all { it.cause == null }, "Returned failures must not fabricate exception stacks")
        fixture.host.close()
    }
    @Test fun `cooldown refusal keeps failed completion and emits no artificial exception`() {
        var calls = 0
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            calls++; ExecutionOutcome.Failed("item.use-cooldown", "Item interaction was not admitted")
        })
        val input = plan(fixture); second(input); execution(input, "message", "second")
        val program = fixture.host.prepareGraph("cooldown", input)
        program.stageForInvocation(); program.activate()
        val result = program.invoke("arrival", occurrence(), null).toCompletableFuture()
        fixture.scheduler.advance(10)
        assertFalse(result.join())
        assertEquals(1, calls); assertEquals(0, program.occurrenceCount)
        assertEquals(listOf("execution.action-failed", "graph.execution-failed"), fixture.diagnostics.map { it.code })
        assertTrue(fixture.diagnostics.all { it.cause == null && it.outcomeCode == "item.use-cooldown" })
        fixture.host.close()
    }
    @Test fun `pause gates queued events and resume preserves subscriptions`() {
        val fixture = LifecycleFixture(); val program = fixture.host.prepareGraph("pause", plan(fixture))
        program.stage(); program.activate(); fixture.emit(player); program.pause(); fixture.scheduler.advance(5)
        assertTrue(fixture.messages.isEmpty())
        program.activate(); fixture.emit(player); fixture.scheduler.advance(5)
        assertEquals(1, fixture.messages.size); fixture.host.close()
    }
    @Test fun `quit and program retirement fence delayed completion`() {
        for (quit in listOf(true, false)) {
            lateinit var resume: Continuation<Unit>
            var calls = 0
            val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
                calls++; suspendCoroutine<Unit> { resume = it }; ExecutionOutcome.Completed("out")
            })
            val input = plan(fixture); second(input); execution(input, "message", "second")
            val program = fixture.host.prepareGraph("late", input); program.stage(); program.activate()
            fixture.emit(player); fixture.scheduler.advance(5)
            if (quit) fixture.host.retirePlayer(player) else program.close()
            assertEquals(0, program.occurrenceCount)
            resume.resume(Unit); fixture.scheduler.advance(5)
            assertEquals(1, calls); assertEquals(0, fixture.host.pendingJobs); fixture.host.close()
        }
    }
    @Test fun `generation tick budget is shared across independent programs including evaluator work`() {
        val fixture = LifecycleFixture(limits = HostLimits(maxGraphStepsPerTick = 1))
        val first = fixture.host.prepareGraph("one", plan(fixture)); val second = fixture.host.prepareGraph("two", plan(fixture))
        first.stage(); first.activate(); second.stage(); second.activate()
        fixture.emit(player); fixture.scheduler.advance(3)
        assertTrue(fixture.messages.isEmpty()) // Event tick, then two evaluator steps share two ticks.
        fixture.scheduler.advance(); assertEquals(1, fixture.messages.size)
        fixture.scheduler.advance(); assertEquals(2, fixture.messages.size)
        fixture.host.close(); assertEquals(0, fixture.scheduler.pending)
    }
    @Test fun `queue overflow cancels the whole occurrence before queued branches execute`() {
        val fixture = LifecycleFixture(limits = HostLimits(maxGraphQueuedSteps = 1, maxGraphStepsPerTick = 1))
        val input = plan(fixture); second(input); execution(input, "arrival", "second")
        val program = fixture.host.prepareGraph("overflow", input); program.stage(); program.activate()
        fixture.emit(player); fixture.scheduler.advance(5)
        assertTrue(fixture.messages.isEmpty()); assertEquals(0, program.occurrenceCount)
        assertTrue(fixture.diagnostics.any { it.code == "graph.admission-failed" })
        assertEquals(0, fixture.scheduler.pending); fixture.host.close()
    }
    @Test fun `one evaluator fills two inputs with a single evaluation per consumer`() {
        var count = 0
        val fixture = LifecycleFixture("example:welcome_text" to RegisteredEntry.Value("example:welcome_text") {
            count++; EntryValue.StringValue("Shared result")
        }, manifestPatch = { manifest ->
            val message = manifest.getAsJsonArray("entries").first { it.asJsonObject["id"].asString == "example:message" }.asJsonObject
            message.getAsJsonArray("consumes").add(JsonParser.parseString("""{"key":"example:alternate","type":{"kind":"string"}}"""))
            message.getAsJsonArray("ports").add(JsonParser.parseString("""{"id":"alternate","direction":"input","channel":"value","context":"example:alternate","type":{"kind":"string"}}"""))
        })
        val input = plan(fixture)
        node(input, "message").getAsJsonArray("inputs").add(JsonParser.parseString("""{"context":"example:alternate","node":"welcome","output":"result"}"""))
        val program = fixture.host.prepareGraph("memo", input); program.stage(); program.activate()
        fixture.emit(player); fixture.scheduler.advance(5)
        assertEquals(1, count); assertEquals(listOf("Shared result"), fixture.messages); fixture.host.close()
    }
    @Test fun `occurrence quota refuses overflow and recovers after completion`() {
        val fixture = LifecycleFixture(limits = HostLimits(maxGraphStepsPerTick = 1, maxGraphOccurrences = 1, maxPlayerGraphOccurrences = 1))
        val first = fixture.host.prepareGraph("first", plan(fixture)); val second = fixture.host.prepareGraph("second", plan(fixture))
        first.stage(); first.activate(); second.stage(); second.activate()
        fixture.emit(player); fixture.scheduler.advance(2)
        assertTrue(fixture.messages.isEmpty()) // Event tick, then one evaluator tick; action must wait.
        fixture.scheduler.advance(1); assertEquals(1, fixture.messages.size)
        assertTrue(fixture.diagnostics.any { it.code == "graph.admission-failed" })
        fixture.emit(player); fixture.scheduler.advance(5); assertEquals(2, fixture.messages.size)
        fixture.host.close(); assertTrue(first.closed); assertTrue(second.closed)
    }
    @Test fun `managed behavior owns its resource until finish or program retirement`() {
        for (finish in listOf(true, false)) {
            val fixture = LifecycleFixture(); val input = plan(fixture)
            val display = node(input, "message").deepCopy().apply {
                addProperty("id", "display"); addProperty("entryId", "example:display")
                addProperty("entrySha256", CanonicalJson.digest(fixture.descriptors.getValue("example:display")))
                add("inputs", JsonArray()); add("configuration", JsonParser.parseString("""{"message":"Story begins"}"""))
            }
            input.getAsJsonArray("nodes").add(display); input.getAsJsonArray("executionOrder").add("display")
            execution(input, "message", "display")
            val program = fixture.host.prepareGraph("behavior", input); program.stage(); program.activate()
            fixture.emit(player); fixture.scheduler.advance(5)
            assertEquals(setOf(player), fixture.displays); assertEquals(1, program.occurrenceCount)
            if (finish) fixture.scheduler.advance(100) else program.close()
            assertTrue(fixture.displays.isEmpty()); assertEquals(1, fixture.displayCloses)
            assertEquals(0, program.occurrenceCount); fixture.host.close(); assertEquals(1, fixture.displayCloses)
        }
    }
    @Test fun `condition results are typed inputs evaluated in the inherited frame`() {
        var evaluations = 0
        val observed = mutableListOf<Boolean>()
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            evaluations++
            observed.add((it.values.getValue("example:named") as EntryValue.BooleanValue).value)
            ExecutionOutcome.Completed(null)
        }, manifestPatch = { manifest ->
            val message = manifest.getAsJsonArray("entries").first { it.asJsonObject["id"].asString == "example:message" }.asJsonObject
            message.getAsJsonArray("consumes").add(JsonParser.parseString("""{"key":"example:named","type":{"kind":"boolean"}}"""))
            message.getAsJsonArray("ports").add(JsonParser.parseString("""{"id":"named","direction":"input","channel":"condition","context":"example:named","type":{"kind":"boolean"}}"""))
        })
        val input = plan(fixture)
        input.getAsJsonArray("nodes").add(node(input, "welcome").deepCopy().apply {
            addProperty("id", "condition"); addProperty("entryId", "example:named_player")
            addProperty("entrySha256", CanonicalJson.digest(fixture.descriptors.getValue("example:named_player")))
        })
        node(input, "message").getAsJsonArray("inputs").add(JsonParser.parseString("""{"context":"example:named","node":"condition","output":"result"}"""))
        val program = fixture.host.prepareGraph("condition", input); program.stage(); program.activate()
        fixture.emit(player, "Jason"); fixture.emit(player, ""); fixture.scheduler.advance(10)
        assertEquals(listOf(true, false), observed); assertEquals(2, evaluations); fixture.host.close()
    }
    @Test fun `ancestor outputs remain distinct from overwritten inherited context`() {
        val observed = mutableListOf<String>()
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            observed.add((it.values.getValue("example:welcome_text") as EntryValue.StringValue).value + "/" +
                (it.values.getValue("example:original_name") as EntryValue.StringValue).value)
            ExecutionOutcome.Completed("out", mapOf("example:player_name" to EntryValue.StringValue("Changed")))
        }, manifestPatch = { manifest ->
            val entries = manifest.getAsJsonArray("entries").associate { it.asJsonObject["id"].asString to it.asJsonObject }
            entries.getValue("example:arrival").getAsJsonArray("ports").add(JsonParser.parseString("""{"id":"name","direction":"output","channel":"value","context":"example:player_name","type":{"kind":"string"}}"""))
            val message = entries.getValue("example:message")
            message.getAsJsonArray("consumes").add(JsonParser.parseString("""{"key":"example:original_name","type":{"kind":"string"}}"""))
            message.getAsJsonArray("produces").add(JsonParser.parseString("""{"key":"example:player_name","type":{"kind":"string"}}"""))
            message.getAsJsonArray("ports").add(JsonParser.parseString("""{"id":"original","direction":"input","channel":"value","context":"example:original_name","type":{"kind":"string"}}"""))
        })
        val input = plan(fixture)
        node(input, "message").getAsJsonArray("inputs").add(JsonParser.parseString("""{"context":"example:original_name","node":"arrival","output":"name"}"""))
        second(input); execution(input, "message", "second")
        val program = fixture.host.prepareGraph("context", input); program.stage(); program.activate()
        fixture.emit(player); fixture.scheduler.advance(10)
        assertEquals(listOf("Welcome, Jason!/Jason", "Welcome, Changed!/Jason"), observed); fixture.host.close()
    }

    @Test fun `invalid preparation and partial subscription failure preserve existing programs`() {
        val fixture = LifecycleFixture(limits = HostLimits(maxSubscriptions = 2))
        val old = fixture.host.prepareGraph("old", plan(fixture)); old.stage(); old.activate()
        val bad = plan(fixture); node(bad, "message").addProperty("entrySha256", "0".repeat(64))
        assertThrows(IllegalArgumentException::class.java) { fixture.host.prepareGraph("bad", bad) }
        val candidate = plan(fixture)
        candidate.getAsJsonArray("nodes").add(node(candidate, "arrival").deepCopy().apply { addProperty("id", "another") })
        candidate.getAsJsonArray("nodes").add(node(candidate, "arrival").deepCopy().apply { addProperty("id", "extra") })
        candidate.add("executionOrder", JsonParser.parseString("""["another","arrival","extra","message"]"""))
        val next = fixture.host.prepareGraph("next", candidate)
        assertThrows(IllegalArgumentException::class.java) { next.stage() }
        assertTrue(next.closed); assertTrue(old.active)
        fixture.emit(player); fixture.scheduler.advance(5); assertEquals(1, fixture.messages.size)
        fixture.host.close(); assertTrue(fixture.listeners.isEmpty())
    }
}
