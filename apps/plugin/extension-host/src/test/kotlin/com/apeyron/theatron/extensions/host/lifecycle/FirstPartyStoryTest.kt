package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.story.StoryValues
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.util.UUID
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

/** Real verified package executors and graph routing, with a controlled module-owned projection. */
class FirstPartyStoryTest {

    @Test fun `authored text keeps plain formatting exact values and one read per repeated variable`() {
        val fixture = JsonParser.parseString(java.nio.file.Files.readString(java.nio.file.Path.of(
            System.getProperty("theatron.extensionFixtures"), "story-text-v1.json"))).asJsonObject
        FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID()
            f.values[player to "story:score"] = StoryValues.IntegerValue(12)
            f.values[player to "story:phase"] = StoryValues.EnumValue("open")
            f.values[player to "story:flag"] = StoryValues.BooleanValue(false)
            f.values[player to "story:price"] = StoryValues.DecimalValue("999999999.12345678")
            val program = f.host.prepareGraph("authored-text", fixture.getAsJsonObject("compiled"))
            program.stage(); program.activate()
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(100)
            assertTrue(f.diagnostics.isEmpty(), f.diagnostics.toString())
            assertEquals(listOf(player to "<red>Alice: 12/12; open; 999999999.12345678 🌍"), f.messages)
            assertEquals(3, f.reads.size)
            assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `authored nested conditions short circuit external reads and preserve not and both branches`() {
        val fixture = JsonParser.parseString(java.nio.file.Files.readString(java.nio.file.Path.of(
            System.getProperty("theatron.extensionFixtures"), "story-branches-v1.json"))).asJsonObject
        FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID()
            val program = f.host.prepareGraph("authored-branches", fixture.getAsJsonObject("compiled"))
            program.stageForInvocation(); program.activate()
            fun execute(score: Long, phase: String, flag: Boolean, price: String?, accepted: Boolean, readKeys: List<String>) {
                f.values[player to "story:score"] = StoryValues.IntegerValue(score)
                f.values[player to "story:phase"] = StoryValues.EnumValue(phase)
                f.values[player to "story:flag"] = StoryValues.BooleanValue(flag)
                f.values.remove(player to "external:price")
                if (price != null) f.values[player to "external:price"] = StoryValues.DecimalValue(price)
                f.reads.clear(); f.messages.clear()
                val result = program.invoke("start", EventOccurrence(player, "out", emptyMap())).toCompletableFuture()
                f.scheduler.advance(20)
                assertTrue(result.join()); assertEquals(listOf(player to if (accepted) "Accepted" else "Rejected"), f.messages)
                assertEquals(readKeys, f.reads.map { it.second })
            }
            execute(0, "locked", false, null, false, listOf("story:score"))
            execute(5, "locked", true, null, false, listOf("story:score", "story:phase"))
            execute(5, "open", true, null, true, listOf("story:score", "story:phase", "story:flag"))
            execute(5, "open", false, "1.5", true, listOf("story:score", "story:phase", "story:flag", "external:price"))
            execute(5, "open", false, "1.49999999", false, listOf("story:score", "story:phase", "story:flag", "external:price"))
            assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `external entries use the typed external contract and fresh player values`() {
        FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID()
            fun config(type: String) = JsonParser.parseString("""{"binding":{"kind":"theatron:external.$type","key":"external:$type"}}""").asJsonObject
            f.values[player to "external:boolean"] = StoryValues.BooleanValue(true)
            f.values[player to "external:integer"] = StoryValues.IntegerValue(12)
            f.values[player to "external:decimal"] = StoryValues.DecimalValue("1.23456789")
            assertTrue(f.host.condition("theatron:story.external-boolean", player, config("boolean"), emptyMap()))
            assertEquals(EntryValue.IntegerValue(12), f.host.value("theatron:story.external-integer", player, config("integer"), emptyMap()))
            assertEquals(EntryValue.DecimalValue("1.23456789"), f.host.value("theatron:story.external-decimal", player, config("decimal"), emptyMap()))
            f.values[player to "external:integer"] = StoryValues.IntegerValue(24)
            assertEquals(EntryValue.IntegerValue(24), f.host.value("theatron:story.external-integer", player, config("integer"), emptyMap()))
            assertThrows(Exception::class.java) { f.host.value("theatron:story.external-integer", player, config("decimal"), emptyMap()) }
            assertEquals(4, f.reads.size)
        }
    }

    @Test fun `write entries wait for module commit and stop on rejection`() {
        for (name in listOf("integer-add", "integer-set", "boolean-set", "decimal-add", "decimal-set", "enum-set"))
        for (reject in listOf(false, true)) FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID()
            val config = f.configuration(name.substringBefore("-")).apply {
                when (name.substringBefore('-')) {
                    "boolean" -> addProperty("value", true)
                    "decimal" -> addProperty("value", "999999999999999999.99999999")
                    "enum" -> addProperty("value", "open")
                    else -> addProperty("value", 1)
                }
            }
            val outcomes = mutableListOf<ExecutionOutcome>()
            val operand = when (name.substringBefore('-')) {
                "boolean" -> EntryValue.BooleanValue(true)
                "decimal" -> EntryValue.DecimalValue("999999999999999999.99999999")
                "enum" -> EntryValue.StringValue("open")
                else -> EntryValue.IntegerValue(1)
            }
            f.host.execute("theatron:story.$name", "write", player, config,
                mapOf("theatron:story.operand" to operand), outcomes::add)
            when (name.substringBefore('-')) {
                "decimal" -> assertEquals(StoryValues.DecimalValue("999999999999999999.99999999"), f.writes.single().operand())
                "enum" -> assertEquals(StoryValues.EnumValue("open"), f.writes.single().operand())
            }
            assertTrue(outcomes.isEmpty())
            assertEquals(1, f.writes.size)
            assertEquals(player, f.writes.single().playerId())
            assertEquals(if (name.endsWith("add")) com.apeyron.theatron.api.story.StoryState.MutationOperation.ADD
                else com.apeyron.theatron.api.story.StoryState.MutationOperation.SET, f.writes.single().operation())
            if (reject) f.writeCompletion.completeExceptionally(IllegalArgumentException("Variable limit exceeded"))
            else f.writeCompletion.complete(com.apeyron.theatron.api.story.StoryState.MutationResult(true, false, 1))
            f.scheduler.advance(2)
            if (reject) assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            else assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
        }
    }

    @Test fun `all typed package entries read current player values without caching or coercion`() {
        FirstPartyStoryFixture().use { f ->
            val alice = UUID.randomUUID(); val bob = UUID.randomUUID()
            val values = mapOf("boolean" to StoryValues.BooleanValue(true), "integer" to StoryValues.IntegerValue(9_007_199_254_740_991),
                "decimal" to StoryValues.DecimalValue("999999999999999999.99999999"), "enum" to StoryValues.EnumValue("open"))
            values.forEach { (type, value) -> f.values[alice to "story:$type"] = value }
            assertTrue(f.host.condition("theatron:story.boolean", alice, f.configuration("boolean"), emptyMap()))
            assertEquals(EntryValue.IntegerValue(9_007_199_254_740_991), f.host.value("theatron:story.integer", alice, f.configuration("integer"), emptyMap()))
            assertEquals(EntryValue.DecimalValue("999999999999999999.99999999"), f.host.value("theatron:story.decimal", alice, f.configuration("decimal"), emptyMap()))
            assertEquals(EntryValue.StringValue("open"), f.host.value("theatron:story.enum", alice, f.configuration("enum"), emptyMap()))
            f.values[alice to "story:integer"] = StoryValues.IntegerValue(-7)
            f.values[bob to "story:integer"] = StoryValues.IntegerValue(42)
            assertEquals(EntryValue.IntegerValue(-7), f.host.value("theatron:story.integer", alice, f.configuration("integer"), emptyMap()))
            assertEquals(EntryValue.IntegerValue(42), f.host.value("theatron:story.integer", bob, f.configuration("integer"), emptyMap()))
            assertEquals(6, f.reads.size); assertTrue(f.diagnostics.isEmpty()); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `typed configuration rejects absent mismatched or malformed references before reads`() {
        FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID()
            for (configuration in listOf(JsonObject(), f.configuration("enum"), JsonParser.parseString("""{"variable":{"kind":"theatron:variable.integer","key":"../bad"}}""").asJsonObject)) {
                val error = assertThrows(IllegalStateException::class.java) { f.host.value("theatron:story.integer", player, configuration, emptyMap()) }
                assertInstanceOf(IllegalArgumentException::class.java, error.cause)
            }
            assertTrue(f.reads.isEmpty())
        }
    }

    @Test fun `failed reads and wrong provider value types never synthesize a result and later reads recover`() {
        FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID()
            assertThrows(Exception::class.java) { f.host.value("theatron:story.integer", player, f.configuration("integer"), emptyMap()) }
            f.values[player to "story:integer"] = StoryValues.EnumValue("wrong")
            assertThrows(Exception::class.java) { f.host.value("theatron:story.integer", player, f.configuration("integer"), emptyMap()) }
            f.values[player to "story:integer"] = StoryValues.IntegerValue(0)
            assertEquals(EntryValue.IntegerValue(0), f.host.value("theatron:story.integer", player, f.configuration("integer"), emptyMap()))
            assertEquals(2, f.diagnostics.count { it.code == "evaluation.failed" })
        }
    }

    @Test fun `a real graph branches on a Story Boolean and sends the current enum key`() {
        FirstPartyStoryFixture().use { f ->
            val player = UUID.randomUUID(); val graph = f.graph(); val before = CanonicalJson.encode(graph)
            val program = f.host.prepareGraph("story-read", graph); program.stage(); program.activate()
            f.values[player to "story:boolean"] = StoryValues.BooleanValue(false)
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertTrue(f.messages.isEmpty()); assertEquals(listOf(player to "story:boolean"), f.reads)
            f.values[player to "story:boolean"] = StoryValues.BooleanValue(true)
            f.values[player to "story:enum"] = StoryValues.EnumValue("open")
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(listOf(player to "open"), f.messages)
            f.values.remove(player to "story:enum")
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(1, f.messages.size); assertFalse(f.diagnostics.isEmpty()); assertEquals(0, program.occurrenceCount)
            assertEquals(before, CanonicalJson.encode(graph))
        }
    }

    @Test fun `Story admission requires its exact contract and no Flow dependency`() {
        FirstPartyStoryFixture().use { f ->
            val story = listOf(f.artifacts.first())
            assertEquals(1, ExtensionLoader.load(story, setOf(ContractVersion("theatron:story", "1.0.0"), ContractVersion("theatron:story-writes", "1.0.0"), ContractVersion("theatron:story-external", "1.0.0"))).size)
            for (available in listOf(emptySet(), setOf(ContractVersion("theatron:story", "2.0.0")))) {
                assertThrows(IllegalArgumentException::class.java) { ActivationPlan.resolve(story, available) }
            }
        }
    }

    @Test fun `provider revocation retires dependent programs and queued reads`() {
        FirstPartyStoryFixture().use { f ->
            val program = f.host.prepareGraph("story-read", f.graph()); program.stage(); program.activate()
            f.listeners.single().accept(UUID.randomUUID(), "Alice")
            f.bindings.revoke("theatron:story"); f.scheduler.advance(10)
            assertTrue(program.closed); assertFalse(f.host.active); assertTrue(f.reads.isEmpty())
            assertTrue(f.listeners.isEmpty()); assertTrue(f.messages.isEmpty()); assertEquals(0, f.scheduler.pending)
        }
    }
}
