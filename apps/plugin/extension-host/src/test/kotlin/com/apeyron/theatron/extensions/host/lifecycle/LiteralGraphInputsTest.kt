package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID

class LiteralGraphInputsTest {
    private val player = UUID.randomUUID()
    private fun fixture(maxLength: Int = 160) = LifecycleFixture(manifestPatch = { manifest ->
        for ((id, field, context, port) in listOf(
            listOf("example:message", "message", "example:welcome_text", "text"),
            listOf("example:welcome_text", "name", "example:player_name", "name"),
            listOf("example:named_player", "name", "example:player_name", "name"),
        )) {
            val entry = manifest.getAsJsonArray("entries").first { it.asJsonObject["id"].asString == id }.asJsonObject
            entry.add("configuration", JsonParser.parseString("""{"root":"settings","nodes":[{"id":"settings","kind":"object","fields":[{"key":"$field","schema":"text","required":false}]},{"id":"text","kind":"string","maxLength":$maxLength}]}"""))
            val ports = entry.getAsJsonArray("ports")
            val existing = ports.firstOrNull { it.asJsonObject["id"].asString == port }?.asJsonObject
            if (existing != null) existing.addProperty("literalField", field)
            else ports.add(JsonParser.parseString("""{"id":"$port","direction":"input","channel":"value","type":{"kind":"string"},"context":"$context","literalField":"$field"}"""))
        }
    })
    private fun plan(fixture: LifecycleFixture, literal: String? = null, provider: Boolean = false): JsonObject {
        val plan = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","message"],"nodes":[
            {"id":"arrival","entryId":"example:arrival","revision":1,"configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
            {"id":"message","entryId":"example:message","revision":1,"configuration":{},"execution":[],"inputs":[]}
        ]}""").asJsonObject
        val message = plan.getAsJsonArray("nodes")[1].asJsonObject
        literal?.let { message.getAsJsonObject("configuration").addProperty("message", it) }
        if (provider) {
            plan.getAsJsonArray("nodes").add(JsonParser.parseString("""{"id":"value","entryId":"example:welcome_text","revision":1,"configuration":{"name":"Literal"},"execution":[],"inputs":[]}"""))
            message.getAsJsonArray("inputs").add(JsonParser.parseString("""{"context":"example:welcome_text","node":"value","output":"result"}"""))
        }
        for (node in plan.getAsJsonArray("nodes")) node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(fixture.descriptors.getValue(node.asJsonObject["entryId"].asString)))
        return plan
    }
    @Test fun `literal and provider sources execute through the same action and nested value`() {
        for (provider in listOf(false, true)) {
            val fixture = fixture()
            try {
                val graph = plan(fixture, if (provider) null else "Configured message", provider)
                val canonical = CanonicalJson.encode(graph)
                val program = fixture.host.prepareGraph("literal", graph); program.stage(); program.activate()
                fixture.emit(player, "InheritedName"); fixture.scheduler.advance(10)
                assertEquals(listOf(if (provider) "Welcome, Literal!" else "Configured message"), fixture.messages)
                assertEquals(canonical, CanonicalJson.encode(graph))
                assertTrue(fixture.diagnostics.isEmpty())
                assertEquals(0, program.occurrenceCount)
                assertEquals(0, fixture.host.instanceCount)
            } finally { fixture.host.close() }
            assertTrue(fixture.listeners.isEmpty()); assertEquals(0, fixture.scheduler.pending)
        }
    }
    @Test fun `missing and ambiguous sources fail before subscriptions or gameplay`() {
        val fixture = fixture()
        try {
            for (graph in listOf(plan(fixture), plan(fixture, "Both sources", true))) {
                val error = assertThrows(IllegalArgumentException::class.java) { fixture.host.prepareGraph("invalid", graph) }
                assertTrue(error.message!!.contains("exactly one"))
                assertTrue(fixture.listeners.isEmpty()); assertTrue(fixture.messages.isEmpty())
            }
        } finally { fixture.host.close() }
    }
    @Test fun `provider output must satisfy the same field bounds before action side effects`() {
        val fixture = fixture(8)
        try {
            // The nested literal fits; its derived welcome does not fit the action's field.
            val program = fixture.host.prepareGraph("bounded", plan(fixture, provider = true))
            program.stage(); program.activate(); fixture.emit(player); fixture.scheduler.advance(10)
            assertTrue(fixture.messages.isEmpty())
            assertTrue(fixture.diagnostics.any { it.code == "graph.execution-failed" })
            assertEquals(0, program.occurrenceCount)
            assertEquals(0, fixture.host.pendingJobs)
            assertEquals(0, fixture.host.instanceCount)
        } finally { fixture.host.close() }
        assertTrue(fixture.listeners.isEmpty()); assertEquals(0, fixture.scheduler.pending)
    }
    @Test fun `literal scalar and reference values preserve their exact runtime representation`() {
        val cases = listOf(
            Triple("boolean", "false", EntryValue.BooleanValue(false)),
            Triple("integer", "9007199254740991", EntryValue.IntegerValue(9007199254740991)),
            Triple("decimal", "\"9007199254740991.123456789\"", EntryValue.DecimalValue("9007199254740991.123456789")),
            Triple("string", "\"hello\"", EntryValue.StringValue("hello")),
            Triple("enum", "\"first\"", EntryValue.StringValue("first")),
            Triple("reference", """{"kind":"theatron:variable","key":"story:chapter/score"}""", EntryValue.ReferenceValue("theatron:variable", "story:chapter/score")),
        )
        for ((kind, literal, expected) in cases) {
            var observed: EntryValue? = null
            val fixture = LifecycleFixture("example:welcome_text" to com.apeyron.theatron.extensions.host.RegisteredEntry.Value("example:welcome_text") {
                observed = it.values["example:player_name"]
                EntryValue.StringValue("ok")
            }, manifestPatch = { manifest ->
                val value = manifest.getAsJsonArray("entries").first { it.asJsonObject["id"].asString == "example:welcome_text" }.asJsonObject
                val schema = JsonObject().apply {
                    addProperty("id", "literal"); addProperty("kind", kind)
                    if (kind == "string") addProperty("maxLength", 160)
                    if (kind == "enum") add("values", JsonParser.parseString("[\"first\",\"second\"]"))
                    if (kind == "reference") addProperty("target", "theatron:variable")
                }
                val type = JsonObject().apply {
                    addProperty("kind", if (kind == "enum") "string" else kind)
                    if (kind == "reference") addProperty("target", "theatron:variable")
                }
                value.add("configuration", JsonParser.parseString("""{"root":"settings","nodes":[{"id":"settings","kind":"object","fields":[{"key":"input","schema":"literal","required":false}]},$schema]}"""))
                value.getAsJsonArray("consumes")[0].asJsonObject.add("type", type)
                value.getAsJsonArray("ports").add(JsonObject().apply {
                    addProperty("id", "input"); addProperty("direction", "input")
                    addProperty("channel", "value"); add("type", type)
                    addProperty("context", "example:player_name"); addProperty("literalField", "input")
                })
            })
            try {
                val graph = plan(fixture, provider = true)
                graph.getAsJsonArray("nodes").first { it.asJsonObject["id"].asString == "value" }.asJsonObject
                    .add("configuration", JsonParser.parseString("""{"input":$literal}"""))
                val program = fixture.host.prepareGraph("typed", graph); program.stage(); program.activate()
                fixture.emit(player); fixture.scheduler.advance(10)
                assertEquals(expected, observed, kind)
                assertEquals(listOf("ok"), fixture.messages)
                assertTrue(fixture.diagnostics.isEmpty())
                assertEquals(0, program.occurrenceCount)
            } finally { fixture.host.close() }
            assertEquals(0, fixture.scheduler.pending)
        }
    }
    @Test fun `pure conditions cannot bypass provider field constraints`() {
        val fixture = fixture(3)
        try {
            assertTrue(fixture.host.condition("example:named_player", player, JsonObject(), mapOf("example:player_name" to EntryValue.StringValue("Joe"))))
            assertThrows(IllegalStateException::class.java) {
                fixture.host.condition("example:named_player", player, JsonObject(), mapOf("example:player_name" to EntryValue.StringValue("Jason")))
            }
            assertEquals(0, fixture.host.ownedResources)
        } finally { fixture.host.close() }
    }
}
