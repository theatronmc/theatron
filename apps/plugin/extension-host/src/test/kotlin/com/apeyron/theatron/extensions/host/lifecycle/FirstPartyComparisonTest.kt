package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.story.StoryValues
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.util.UUID
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class FirstPartyComparisonTest {
    private val player = UUID.randomUUID()
    private fun compare(f: FirstPartyStoryFixture, type: String, operator: String, left: EntryValue, right: EntryValue): Boolean =
        f.host.condition("theatron:logic.compare_$type", player, JsonObject().apply { addProperty("operator", operator) },
            mapOf("theatron:logic.compare_left" to left, "theatron:logic.compare_right" to right))

    @Test fun `all numeric operators preserve exact order at domain boundaries`() {
        FirstPartyStoryFixture().use { f ->
            val operands = listOf(
                "integer" to listOf(EntryValue.IntegerValue(-9_007_199_254_740_991), EntryValue.IntegerValue(0), EntryValue.IntegerValue(9_007_199_254_740_991)),
                "decimal" to listOf(EntryValue.DecimalValue("-999999999999999999.999999999"), EntryValue.DecimalValue("0"), EntryValue.DecimalValue("999999999999999999.999999999")))
            for ((type, values) in operands) for (left in values.indices) for (right in values.indices) {
                for ((operator, expected) in mapOf("eq" to (left == right), "neq" to (left != right), "gt" to (left > right),
                    "gte" to (left >= right), "lt" to (left < right), "lte" to (left <= right))) {
                    assertEquals(expected, compare(f, type, operator, values[left], values[right]), "$type $left $operator $right")
                }
            }
            assertTrue(compare(f, "decimal", "eq", EntryValue.DecimalValue("-0.000"), EntryValue.DecimalValue("0")))
            assertTrue(compare(f, "decimal", "eq", EntryValue.DecimalValue("1.250000000"), EntryValue.DecimalValue("1.25")))
            assertTrue(compare(f, "decimal", "gt", EntryValue.DecimalValue("999999999999999999.000000002"), EntryValue.DecimalValue("999999999999999999.000000001")))
            assertTrue(f.diagnostics.isEmpty()); assertTrue(f.reads.isEmpty()); assertTrue(f.messages.isEmpty())
        }
    }

    @Test fun `text equality is literal and case sensitive with no number or Unicode coercion`() {
        FirstPartyStoryFixture().use { f ->
            for ((left, right, expected) in listOf(Triple("", "", true), Triple("x".repeat(4096), "x".repeat(4096), true),
                Triple("Open", "open", false), Triple("1", "1.0", false), Triple("é", "e\u0301", false), Triple("<red>Hi", "Hi", false))) {
                assertEquals(expected, compare(f, "string", "eq", EntryValue.StringValue(left), EntryValue.StringValue(right)))
                assertEquals(!expected, compare(f, "string", "neq", EntryValue.StringValue(left), EntryValue.StringValue(right)))
            }
        }
    }

    @Test fun `wrong operand types and unsupported operators fail before producing a Boolean`() {
        FirstPartyStoryFixture().use { f ->
            assertThrows(IllegalStateException::class.java) { compare(f, "integer", "eq", EntryValue.IntegerValue(1), EntryValue.DecimalValue("1")) }
            assertThrows(IllegalStateException::class.java) { compare(f, "decimal", "eq", EntryValue.StringValue("1"), EntryValue.DecimalValue("1")) }
            assertThrows(IllegalStateException::class.java) { compare(f, "string", "gt", EntryValue.StringValue("a"), EntryValue.StringValue("b")) }
            assertThrows(IllegalStateException::class.java) { compare(f, "integer", "Equal to", EntryValue.IntegerValue(1), EntryValue.IntegerValue(1)) }
            assertTrue(compare(f, "integer", "eq", EntryValue.IntegerValue(1), EntryValue.IntegerValue(1)))
        }
    }

    private fun graph(f: FirstPartyStoryFixture, type: String, literal: String): JsonObject {
        val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","branch","message"],"nodes":[
            {"id":"arrival","entryId":"theatron:player.join","configuration":{},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
            {"id":"value","entryId":"theatron:story.${if (type == "string") "enum" else type}","configuration":{},"execution":[],"inputs":[]},
            {"id":"comparison","entryId":"theatron:logic.compare_$type","configuration":{"operator":"eq","right":$literal},"execution":[],"inputs":[{"context":"theatron:logic.compare_left","node":"value","output":"result"}]},
            {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"message","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"comparison","output":"result"}]},
            {"id":"message","entryId":"theatron:player.message","configuration":{"message":"Matched"},"execution":[],"inputs":[]}
        ]}""").asJsonObject
        for (raw in graph.getAsJsonArray("nodes")) {
            val node = raw.asJsonObject
            if (node["id"].asString == "value") node.add("configuration", f.configuration(if (type == "string") "enum" else type))
            node.addProperty("revision", 1); node.addProperty("entrySha256", CanonicalJson.digest(f.entries.getValue(node["entryId"].asString)))
        }
        return graph
    }

    @Test fun `Story providers and canonical literals select only the matching branch and recover after a failed read`() {
        for ((type, literal, value) in listOf(Triple("integer", "9007199254740991", StoryValues.IntegerValue(9_007_199_254_740_991)),
            Triple("decimal", "\"999999999999999999.00000001\"", StoryValues.DecimalValue("999999999999999999.00000001")),
            Triple("string", "\"open\"", StoryValues.EnumValue("open")))) FirstPartyStoryFixture().use { f ->
            val plan = graph(f, type, literal); val canonical = CanonicalJson.encode(plan)
            val program = f.host.prepareGraph("compare-$type", plan); program.stage(); program.activate()
            val key = "story:" + if (type == "string") "enum" else type
            f.values[player to key] = when (type) {
                "integer" -> StoryValues.IntegerValue(0)
                "decimal" -> StoryValues.DecimalValue("0")
                else -> StoryValues.EnumValue("closed")
            }
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertTrue(f.messages.isEmpty()); assertTrue(f.diagnostics.isEmpty())
            f.values[player to key] = value
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(listOf(player to "Matched"), f.messages)
            f.values.remove(player to key)
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(1, f.messages.size); assertFalse(f.diagnostics.isEmpty()); assertEquals(0, program.occurrenceCount)
            f.values[player to key] = value
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(2, f.messages.size); assertEquals(canonical, CanonicalJson.encode(plan))
            f.bindings.revoke("theatron:story"); assertTrue(program.closed)
        }
    }

    @Test fun `either comparison operand can be a literal or a provider without stored source flags`() {
        for (leftProvider in listOf(false, true)) for (rightProvider in listOf(false, true)) FirstPartyStoryFixture().use { f ->
            val plan = graph(f, "integer", "7")
            val nodes = plan.getAsJsonArray("nodes")
            val source = nodes[1].asJsonObject
            val comparison = nodes[2].asJsonObject
            val config = comparison.getAsJsonObject("configuration")
            val inputs = comparison.getAsJsonArray("inputs")
            if (!leftProvider) { config.addProperty("left", 7); inputs.remove(0) }
            if (rightProvider) {
                config.remove("right")
                val second = source.deepCopy(); second.addProperty("id", "rightValue")
                second.add("configuration", f.configuration("integer", "other")); nodes.add(second)
                inputs.add(JsonParser.parseString("""{"context":"theatron:logic.compare_right","node":"rightValue","output":"result"}"""))
            }
            if (!leftProvider) nodes.remove(source)
            f.values[player to "story:integer"] = StoryValues.IntegerValue(7)
            f.values[player to "story:other"] = StoryValues.IntegerValue(7)
            val program = f.host.prepareGraph("sources", plan); program.stage(); program.activate()
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(listOf(player to "Matched"), f.messages)
            assertEquals((if (leftProvider) 1 else 0) + (if (rightProvider) 1 else 0), f.reads.size)
            assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `comparison graphs reject missing ambiguous fractional and out of domain literals`() {
        FirstPartyStoryFixture().use { f ->
            val invalid = listOf(graph(f, "integer", "1.5"), graph(f, "integer", "9007199254740992"),
                graph(f, "decimal", "\"1e2\""), graph(f, "decimal", "\"0.0000000001\""), graph(f, "string", "1"))
            val missing = graph(f, "integer", "1"); missing.getAsJsonArray("nodes")[2].asJsonObject.getAsJsonObject("configuration").remove("right")
            val ambiguous = graph(f, "integer", "1"); ambiguous.getAsJsonArray("nodes")[2].asJsonObject.getAsJsonObject("configuration").addProperty("left", 1)
            for (plan in invalid + listOf(missing, ambiguous)) assertThrows(IllegalArgumentException::class.java) { f.host.prepareGraph("invalid", plan) }
            assertTrue(f.listeners.isEmpty()); assertTrue(f.reads.isEmpty()); assertTrue(f.messages.isEmpty())
        }
    }
}
