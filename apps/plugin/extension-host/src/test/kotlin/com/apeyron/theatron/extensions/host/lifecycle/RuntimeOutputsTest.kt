package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID

class RuntimeOutputsTest {
    private val player = UUID.randomUUID()
    private val consumed = mapOf("example:welcome_text" to EntryValue.StringValue("Welcome"))
    private fun action(executor: ActionExecutor) = "example:message" to RegisteredEntry.Action("example:message", executor)
    private fun run(fixture: LifecycleFixture): ExecutionOutcome {
        var outcome: ExecutionOutcome? = null
        fixture.host.execute("example:message", "action", player, JsonObject(), consumed) { outcome = it }
        assertEquals(0, fixture.host.instanceCount)
        assertEquals(0, fixture.host.ownedResources)
        fixture.host.close()
        return outcome!!
    }
    private fun produces(manifest: JsonObject) {
        manifest.getAsJsonArray("entries").single { it.asJsonObject["id"].asString == "example:message" }.asJsonObject
            .add("produces", JsonParser.parseString("""[{"key":"example:written","type":{"kind":"boolean"}}]"""))
    }
    @Test fun `a declared domain error branch is a normal explicit completion`() {
        val result = run(LifecycleFixture(action { ExecutionOutcome.Completed("error") }))
        assertEquals(ExecutionOutcome.Completed("error"), result)
    }
    @Test fun `null output deliberately terminates instead of choosing a default edge`() {
        assertEquals(ExecutionOutcome.Completed(null), run(LifecycleFixture(action { ExecutionOutcome.Completed(null) })))
    }
    @Test fun `undeclared output becomes one failure after closing resources`() {
        var closed = 0
        val fixture = LifecycleFixture(action { context -> context.own(AutoCloseable { closed++ }); ExecutionOutcome.Completed("unknown") })
        val result = run(fixture)
        assertEquals("execution.output-invalid", (result as ExecutionOutcome.Failed).code)
        assertEquals(1, closed)
        assertEquals(1, fixture.diagnostics.count { it.code == "execution.output-invalid" })
    }
    @Test fun `complete produced context is checked and detached before forwarding`() {
        val values = mutableMapOf<String, EntryValue>("example:written" to EntryValue.BooleanValue(true))
        val result = ExecutionOutcome.Completed("out", values)
        values["example:written"] = EntryValue.StringValue("changed")
        val fixture = LifecycleFixture(action { result }, manifestPatch = ::produces)
        assertEquals(EntryValue.BooleanValue(true), (run(fixture) as ExecutionOutcome.Completed).values["example:written"])
        assertThrows(UnsupportedOperationException::class.java) { (result.values as MutableMap).clear() }
    }
    @Test fun `missing wrong and undeclared produced values never complete a path`() {
        val variants = listOf(emptyMap(), mapOf("example:written" to EntryValue.StringValue("wrong")),
            mapOf("example:written" to EntryValue.BooleanValue(true), "example:extra" to EntryValue.BooleanValue(true)))
        for (values in variants) {
            val fixture = LifecycleFixture(action { ExecutionOutcome.Completed("out", values) }, manifestPatch = ::produces)
            assertEquals("execution.output-invalid", (run(fixture) as ExecutionOutcome.Failed).code)
        }
    }
    @Test fun `behavior must also return a declared output and closes on invalid completion`() {
        var closed = 0
        val fixture = LifecycleFixture("example:display" to RegisteredEntry.Behavior("example:display") { context ->
            context.own(AutoCloseable { closed++ }); ExecutionOutcome.Completed("unknown")
        })
        var result: ExecutionOutcome? = null
        fixture.host.execute("example:display", "behavior", player, JsonObject().apply { addProperty("message", "display") }, emptyMap()) { result = it }
        assertEquals("execution.output-invalid", (result as ExecutionOutcome.Failed).code)
        assertEquals(1, closed); assertEquals(0, fixture.host.ownedResources)
        fixture.host.close()
    }
    @Test fun `events reject undeclared ports missing values and incorrect produced types`() {
        for ((output, values) in listOf("unknown" to mapOf("example:player_name" to EntryValue.StringValue("Jason")),
            "out" to emptyMap(), "out" to mapOf("example:player_name" to EntryValue.BooleanValue(true)))) {
            var emit: ((EventOccurrence) -> Unit)? = null
            val fixture = LifecycleFixture("example:arrival" to RegisteredEntry.Event("example:arrival") { _, callback -> emit = callback; AutoCloseable { } })
            var delivered = 0
            fixture.host.subscribe("example:arrival", "event", JsonObject()) { delivered++ }
            emit!!(EventOccurrence(player, output, values))
            fixture.scheduler.advance()
            assertEquals(0, delivered); assertEquals(0, fixture.host.queuedEvents)
            assertEquals("event.output-invalid", fixture.diagnostics.single().code)
            fixture.host.close()
        }
    }
    @Test fun `event output and context arrive unchanged after source mutation`() {
        var emit: ((EventOccurrence) -> Unit)? = null
        val fixture = LifecycleFixture("example:arrival" to RegisteredEntry.Event("example:arrival") { _, callback -> emit = callback; AutoCloseable { } })
        var received: EventOccurrence? = null
        fixture.host.subscribe("example:arrival", "event", JsonObject()) { received = it }
        val values = mutableMapOf<String, EntryValue>("example:player_name" to EntryValue.StringValue("Jason"))
        val occurrence = EventOccurrence(player, "out", values)
        values.clear(); emit!!(occurrence); fixture.scheduler.advance()
        val delivered = requireNotNull(received)
        assertEquals("out", delivered.output)
        assertEquals(EntryValue.StringValue("Jason"), delivered.values["example:player_name"])
        assertThrows(UnsupportedOperationException::class.java) { (delivered.values as MutableMap).clear() }
        fixture.host.close()
    }
    @Test fun `public outputs reject malformed names and oversized context`() {
        assertThrows(IllegalArgumentException::class.java) { ExecutionOutcome.Completed("not a port") }
        assertThrows(IllegalArgumentException::class.java) { EventOccurrence(player, "", emptyMap()) }
        assertThrows(IllegalArgumentException::class.java) { ExecutionOutcome.Completed("out", (1..65).associate { "example:k$it" to EntryValue.BooleanValue(true) }) }
    }
}
