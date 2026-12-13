package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID

class StructuredValuesTest {
    private fun json(text: String) = JsonParser.parseString(text).asJsonObject
    private val shape = json("""{"root":"point","nodes":[{"id":"point","kind":"object","fields":[{"key":"x","schema":"coordinate","required":true}]},{"id":"coordinate","kind":"integer","minimum":-100,"maximum":100}]}""")
    private fun patch(manifest: JsonObject) {
        val entry = manifest.getAsJsonArray("entries").single { it.asJsonObject["id"].asString == "example:message" }.asJsonObject
        val type = json("""{"kind":"structured","target":"example:position"}""").apply { add("schema", shape.deepCopy()) }
        entry.getAsJsonArray("produces").add(JsonObject().apply { addProperty("key", "example:position"); add("type", type) })
        entry.getAsJsonArray("ports").add(json("""{"id":"position","direction":"output","channel":"value","context":"example:position"}""").apply { add("type", type.deepCopy()) })
    }
    @Test fun `verified descriptors validate actual structured outputs before continuation`() {
        for ((type, payload, valid) in listOf(
            Triple("example:position", "{\"x\":42}", true),
            Triple("example:velocity", "{\"x\":42}", false),
            Triple("example:position", "{\"x\":101}", false),
            Triple("example:position", "{\"x\":\"42\"}", false),
            Triple("example:position", "{}", false),
            Triple("example:position", "{\"x\":42,\"extra\":1}", false))) {
            val value = EntryValue.StructuredValue(type, json(payload))
            val executor = RegisteredEntry.Action("example:message") { ExecutionOutcome.Completed("out", mapOf("example:position" to value)) }
            val fixture = LifecycleFixture("example:message" to executor, manifestPatch = ::patch)
            try {
                var result: ExecutionOutcome? = null
                fixture.host.execute("example:message", "test", UUID.randomUUID(), JsonObject(), mapOf("example:welcome_text" to EntryValue.StringValue("hello"))) { result = it }
                if (valid) assertEquals(value, (result as ExecutionOutcome.Completed).values["example:position"])
                else assertEquals("execution.output-invalid", (result as ExecutionOutcome.Failed).code)
                assertEquals(0, fixture.host.instanceCount)
                assertEquals(0, fixture.host.ownedResources)
            } finally { fixture.host.close() }
        }
    }
    @Test fun `structured values detach both source and returned trees`() {
        val source = json("""{"x":42}""")
        val value = EntryValue.StructuredValue("example:position", source)
        source.addProperty("x", 99)
        value.value.asJsonObject.addProperty("x", -1)
        assertEquals(42, value.value.asJsonObject["x"].asInt)
        assertEquals(value, EntryValue.StructuredValue("example:position", json("""{"x":42}""")))
    }
    @Test fun `structured values reject unsafe trees and enforce utf8 budget`() {
        val cycle = JsonObject(); cycle.add("self", cycle)
        for (payload in listOf(cycle, json("""{"x":1.5}"""), json("""{"x":9007199254740992}"""), JsonObject().apply { addProperty("text", "é".repeat(8192)) })) {
            assertThrows(Exception::class.java) { EntryValue.StructuredValue("example:position", payload) }
        }
        assertThrows(IllegalArgumentException::class.java) { EntryValue.StructuredValue("invalid", JsonObject()) }
        assertThrows(IllegalArgumentException::class.java) { EntryValue.StructuredValue("example:position", JsonParser.parseString("[]")) }
    }
}
