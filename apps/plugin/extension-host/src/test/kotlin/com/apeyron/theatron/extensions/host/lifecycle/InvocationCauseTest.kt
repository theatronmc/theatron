package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID

/** The host carries a module's cause from the call that admitted work to every later piece of that work. */
class InvocationCauseTest {
    private val player = UUID.randomUUID()
    private fun plan(fixture: LifecycleFixture): JsonObject {
        val result = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","message"],"nodes":[
          {"id":"arrival","entryId":"example:arrival","revision":1,"configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
          {"id":"message","entryId":"example:message","revision":1,"configuration":{},"execution":[],"inputs":[{"context":"example:welcome_text","node":"welcome","output":"result"}]},
          {"id":"welcome","entryId":"example:welcome_text","revision":1,"configuration":{},"execution":[],"inputs":[]}
        ]} """).asJsonObject
        for (node in result.getAsJsonArray("nodes")) node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(fixture.descriptors.getValue(node.asJsonObject["entryId"].asString)))
        return result
    }
    private fun occurrence(name: String) = EventOccurrence(player, "out", mapOf("example:player_name" to EntryValue.StringValue(name)))
    private fun ExecutionContext.name() = (values.getValue("example:player_name") as EntryValue.StringValue).value

    @Test fun `invoked work keeps its own cause across queued steps waits and resumptions`() {
        val seen = mutableListOf<Pair<String, Any?>>()
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") { context ->
            seen.add(context.name() to InvocationCause.current())
            context.pauseTicks(20)
            seen.add("${context.name()} resumed" to InvocationCause.current())
            ExecutionOutcome.Completed("out")
        })
        val program = fixture.host.prepareGraph("caused", plan(fixture)); program.stageForInvocation(); program.activate()
        val first = InvocationCause.within("cause A") { program.invoke("arrival", occurrence("a")) }.toCompletableFuture()
        fixture.scheduler.advance(3)
        // Interleaved with the first occurrence's wait: each occurrence restores its own cause, not the last one set.
        val second = InvocationCause.within("cause B") { program.invoke("arrival", occurrence("b")) }.toCompletableFuture()
        val third = program.invoke("arrival", occurrence("none")).toCompletableFuture()
        assertNull(InvocationCause.current())
        fixture.scheduler.advance(40)
        assertTrue(first.join()); assertTrue(second.join()); assertTrue(third.join())
        assertEquals(setOf("a" to "cause A", "a resumed" to "cause A", "b" to "cause B", "b resumed" to "cause B",
            "none" to null, "none resumed" to null), seen.toSet())
        assertEquals(6, seen.size)
        assertNull(InvocationCause.current(), "no cause leaks out of host work")
        program.close(); fixture.host.close()
    }

    @Test fun `queued subscription deliveries keep the cause current when the event was observed`() {
        val seen = mutableListOf<Any?>()
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") {
            seen.add(InvocationCause.current()); ExecutionOutcome.Completed("out")
        })
        val program = fixture.host.prepareGraph("subscribed", plan(fixture)); program.stage(); program.activate()
        InvocationCause.within("observed") { fixture.emit(player) }
        fixture.emit(player, "Other")
        assertNull(InvocationCause.current())
        assertEquals(2, fixture.host.queuedEvents, "both deliveries wait for the pump")
        fixture.scheduler.advance(10)
        assertEquals(listOf("observed", null), seen)
        program.close(); fixture.host.close()
    }

    @Test fun `a direct execution keeps the cause of its caller after resuming`() {
        val seen = mutableListOf<Any?>()
        val fixture = LifecycleFixture("example:message" to RegisteredEntry.Action("example:message") { context ->
            seen.add(InvocationCause.current()); context.pauseTicks(5); seen.add(InvocationCause.current())
            ExecutionOutcome.Completed("out")
        })
        val outcomes = mutableListOf<ExecutionOutcome>()
        InvocationCause.within("direct") {
            fixture.host.execute("example:message", "direct", player, JsonObject(),
                mapOf("example:welcome_text" to EntryValue.StringValue("Hi")), outcomes::add)
        }
        assertNull(InvocationCause.current())
        fixture.scheduler.advance(10)
        assertEquals(listOf<Any?>("direct", "direct"), seen)
        assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
        fixture.host.close()
    }
}
