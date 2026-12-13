package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer

/** Loads the actual thin JAR through verification and the isolated production loader. */
class FirstPartyLogicTest {
    private val player = UUID.randomUUID()
    private fun artifact(): VerifiedArtifact {
        val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.logicRelease")))).asJsonObject
        return ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.logicJar")), release),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
    }
    private class Fixture(artifact: VerifiedArtifact) : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        val key = ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java)
        private val provision = bindings.provide(key, object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>): Registration = error("Pure logic must not subscribe")
            override fun message(playerId: UUID, message: String) = error("Pure logic must not send messages")
        })
        val loaded = ExtensionLoader.load(listOf(artifact), bindings.available())
        val host = GenerationHost(1, loaded, scheduler, bindings, diagnostics::add)
        override fun close() { host.close(); bindings.revoke(key.id) }
    }
    private fun config(value: Boolean) = JsonObject().apply { addProperty("value", value) }
    private fun values(vararg values: Pair<String, Boolean>) = values.associate { (key, value) ->
        "theatron:logic.$key" to EntryValue.BooleanValue(value)
    }
    private fun revisedGraph(f: FirstPartyStoryFixture, graph: JsonObject): JsonObject {
        for (raw in graph.getAsJsonArray("nodes")) raw.asJsonObject.apply {
            addProperty("revision", 1)
            addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(
                f.entries.getValue(get("entryId").asString)))
        }
        return graph
    }
    @Test fun `verified integer sampler exposes its captured output without a player`() {
        Fixture(artifact()).use { f ->
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:logic.random-integer", "sample", null, JsonObject(),
                mapOf("theatron:logic.minimum" to EntryValue.IntegerValue(7),
                    "theatron:logic.maximum" to EntryValue.IntegerValue(7)), outcomes::add)
            f.scheduler.advance(2)
            assertEquals(listOf(ExecutionOutcome.Completed("out",
                mapOf("theatron:logic.sample" to EntryValue.IntegerValue(7)))), outcomes)
            assertTrue(f.diagnostics.isEmpty())
        }
    }
    @Test fun `verified sampling graph feeds two downstream consumers and stops on retirement`() {
        FirstPartyStoryFixture().use { f ->
            val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["join","sample","first","second"],"nodes":[
                {"id":"join","entryId":"theatron:player.join","configuration":{},"inputs":[],"execution":[{"output":"out","node":"sample","input":"in"}]},
                {"id":"sample","entryId":"theatron:logic.random-integer","configuration":{"minimum":7,"maximum":7},"inputs":[],"execution":[{"output":"out","node":"first","input":"in"}]},
                {"id":"text","entryId":"theatron:text.integer","configuration":{},"inputs":[{"context":"theatron:text.scalar","node":"sample","output":"result"}],"execution":[]},
                {"id":"first","entryId":"theatron:player.message","configuration":{},"inputs":[{"context":"theatron:player.message_text","node":"text","output":"result"}],"execution":[{"output":"out","node":"second","input":"in"}]},
                {"id":"second","entryId":"theatron:player.message","configuration":{},"inputs":[{"context":"theatron:player.message_text","node":"text","output":"result"}],"execution":[]}
            ]}""").asJsonObject
            revisedGraph(f, graph)
            val program = f.host.prepareGraph("sample-reuse", graph)
            program.stage(); program.activate()
            val listener = f.listeners.single()
            listener.accept(player, "Sampler")
            f.scheduler.advance(10)
            assertEquals(listOf(player to "7", player to "7"), f.messages)
            assertEquals(0, program.occurrenceCount)
            program.close()
            listener.accept(player, "Retired")
            f.scheduler.advance(10)
            assertEquals(listOf(player to "7", player to "7"), f.messages)
            assertTrue(f.diagnostics.isEmpty())
        }
    }
    @Test fun `verified binary64 sampler exposes its captured output without a player`() {
        Fixture(artifact()).use { f ->
            val value = EntryValue.StructuredValue("theatron:binary64", JsonParser.parseString("""{"value":"7.0"}"""))
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:logic.random-binary64", "sample-binary64", null, JsonObject(),
                mapOf("theatron:logic.minimum_binary64" to value, "theatron:logic.maximum_binary64" to value), outcomes::add)
            f.scheduler.advance(2)
            assertEquals(listOf(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample_binary64" to value))), outcomes)
            assertTrue(f.diagnostics.isEmpty())
        }
    }
    @Test fun `verified binary64 sample feeds two downstream comparisons`() {
        FirstPartyStoryFixture().use { f ->
            val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["join","sample","branch","message"],"nodes":[
                {"id":"join","entryId":"theatron:player.join","configuration":{},"inputs":[],"execution":[{"output":"out","node":"sample","input":"in"}]},
                {"id":"minimum","entryId":"theatron:logic.binary64","configuration":{"value":"7.0"},"inputs":[],"execution":[]},
                {"id":"maximum","entryId":"theatron:logic.binary64","configuration":{"value":"7.0"},"inputs":[],"execution":[]},
                {"id":"sample","entryId":"theatron:logic.random-binary64","configuration":{},"inputs":[
                    {"context":"theatron:logic.minimum_binary64","node":"minimum","output":"result"},
                    {"context":"theatron:logic.maximum_binary64","node":"maximum","output":"result"}],"execution":[{"output":"out","node":"branch","input":"in"}]},
                {"id":"expected","entryId":"theatron:logic.binary64","configuration":{"value":"7.0"},"inputs":[],"execution":[]},
                {"id":"equals","entryId":"theatron:logic.compare_binary64","configuration":{"operator":"eq"},"inputs":[
                    {"context":"theatron:logic.compare_left","node":"sample","output":"result"},
                    {"context":"theatron:logic.compare_right","node":"expected","output":"result"}],"execution":[]},
                {"id":"greater","entryId":"theatron:logic.compare_binary64","configuration":{"operator":"gte"},"inputs":[
                    {"context":"theatron:logic.compare_left","node":"sample","output":"result"},
                    {"context":"theatron:logic.compare_right","node":"expected","output":"result"}],"execution":[]},
                {"id":"both","entryId":"theatron:logic.all","configuration":{},"inputs":[
                    {"context":"theatron:logic.left","node":"equals","output":"result"},
                    {"context":"theatron:logic.right","node":"greater","output":"result"}],"execution":[]},
                {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"inputs":[{"context":"theatron:logic.value","node":"both","output":"result"}],"execution":[{"output":"yes","node":"message","input":"in"}]},
                {"id":"messageText","entryId":"theatron:text.literal","configuration":{"text":"sampled"},"inputs":[],"execution":[]},
                {"id":"message","entryId":"theatron:player.message","configuration":{},"inputs":[{"context":"theatron:player.message_text","node":"messageText","output":"result"}],"execution":[]}
            ]}""").asJsonObject
            revisedGraph(f, graph)
            val program = f.host.prepareGraph("sample-binary64-reuse", graph)
            program.stage(); program.activate()
            f.listeners.single().accept(player, "Sampler")
            f.scheduler.advance(20)
            assertEquals(listOf(player to "sampled"), f.messages)
            assertEquals(0, program.occurrenceCount)
            assertTrue(f.diagnostics.isEmpty(), f.diagnostics.toString())
        }
    }
    @Test fun `verified binary64 literals retain exact finite bits`() {
        Fixture(artifact()).use { f ->
            for ((text, expected) in listOf("0.0" to 0.0, "-0.0" to -0.0, "7.1234567891" to 7.1234567891,
                "4.9E-324" to Double.MIN_VALUE, "1.7976931348623157E308" to Double.MAX_VALUE)) {
                val result = f.host.value("theatron:logic.binary64", player,
                    JsonObject().apply { addProperty("value", text) }, emptyMap()) as EntryValue.StructuredValue
                assertEquals("theatron:binary64", result.typeId)
                assertEquals(text, result.value.asJsonObject["value"].asString)
                assertEquals(java.lang.Double.doubleToRawLongBits(expected),
                    java.lang.Double.doubleToRawLongBits(result.value.asJsonObject["value"].asString.toDouble()))
            }
            assertTrue(f.diagnostics.isEmpty())
        }
    }

    @Test fun `verified binary64 comparisons use primitive ordering including signed zero`() {
        Fixture(artifact()).use { f ->
            val operators = listOf("eq", "neq", "lt", "lte", "gt", "gte")
            val cases = listOf(
                Triple("7.0", "8.0", listOf(false, true, true, true, false, false)),
                Triple("8.0", "7.0", listOf(false, true, false, false, true, true)),
                Triple("7.0", "7.0", listOf(true, false, false, true, false, true)),
                Triple("0.0", "-0.0", listOf(true, false, false, true, false, true)),
                Triple("-0.0", "0.0", listOf(true, false, false, true, false, true)))
            for ((left, right, expected) in cases) for ((index, operator) in operators.withIndex()) {
                fun number(text: String) = EntryValue.StructuredValue("theatron:binary64", JsonObject().apply { addProperty("value", text) })
                assertEquals(expected[index], f.host.condition("theatron:logic.compare_binary64", player,
                    JsonObject().apply { addProperty("operator", operator) }, mapOf(
                        "theatron:logic.compare_left" to number(left), "theatron:logic.compare_right" to number(right))),
                    "$left $operator $right")
            }
            assertTrue(f.diagnostics.isEmpty()); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `verified binary64 rejects malformed literals and connected operands and recovers`() {
        Fixture(artifact()).use { f ->
            for (text in listOf("NaN", "Infinity", "-Infinity", "0x1.cp2", "7.0d", " 7.0", "7.00", "1.0E-999", "", "x".repeat(33))) {
                assertThrows(IllegalStateException::class.java) {
                    f.host.value("theatron:logic.binary64", player, JsonObject().apply { addProperty("value", text) }, emptyMap())
                }
            }
            val valid = EntryValue.StructuredValue("theatron:binary64", JsonParser.parseString("""{"value":"7.0"}"""))
            val invalid = listOf<EntryValue>(
                EntryValue.StructuredValue("theatron:binary64", JsonParser.parseString("""{"value":"NaN"}""")),
                EntryValue.StructuredValue("theatron:binary64", JsonObject()),
                EntryValue.StructuredValue("theatron:other", JsonParser.parseString("""{"value":"7.0"}""")),
                EntryValue.DecimalValue("7.0"))
            val config = JsonObject().apply { addProperty("operator", "eq") }
            for (operand in invalid) assertThrows(IllegalStateException::class.java) {
                f.host.condition("theatron:logic.compare_binary64", player, config,
                    mapOf("theatron:logic.compare_left" to operand, "theatron:logic.compare_right" to valid))
            }
            assertTrue(f.host.condition("theatron:logic.compare_binary64", player, config,
                mapOf("theatron:logic.compare_left" to valid, "theatron:logic.compare_right" to valid)))
            assertTrue(f.diagnostics.isNotEmpty()); assertEquals(0, f.scheduler.pending)
        }
    }

    @Test fun `integer decimal conversion preserves the largest supported integer`() {
        Fixture(artifact()).use { f ->
            assertEquals(EntryValue.DecimalValue("9007199254740991"), f.host.value("theatron:logic.integer-decimal", player, JsonObject(),
                mapOf("theatron:logic.integer" to EntryValue.IntegerValue(9_007_199_254_740_991))))
        }
    }
    @Test fun `all boolean truth tables execute through the verified host`() {
        Fixture(artifact()).use { fixture ->
            assertEquals(16, fixture.loaded.single().entries.size)
            val executor = fixture.loaded.single().entries.getValue("theatron:logic.not") as RegisteredEntry.Condition
            assertNotSame(RuntimeExtension::class.java.classLoader, executor.executor.javaClass.classLoader)
            for (left in listOf(false, true)) {
                assertEquals(left, fixture.host.condition("theatron:logic.boolean", player, config(left), emptyMap()))
                assertEquals(!left, fixture.host.condition("theatron:logic.not", player, JsonObject(), values("value" to left)))
                for (right in listOf(false, true)) {
                    val inputs = values("left" to left, "right" to right)
                    assertEquals(left && right, fixture.host.condition("theatron:logic.all", player, JsonObject(), inputs))
                    assertEquals(left || right, fixture.host.condition("theatron:logic.any", player, JsonObject(), inputs))
                }
            }
            assertTrue(fixture.diagnostics.isEmpty())
            assertEquals(0, fixture.host.ownedResources)
        }
    }
    @Test fun `chance endpoints select exactly one execution output through the verified host`() {
        Fixture(artifact()).use { fixture ->
            for ((probability, output) in listOf("0.0" to "no", "1.0" to "yes")) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                fixture.host.execute("theatron:logic.chance", "chance-$probability", player, JsonObject(),
                    mapOf("theatron:logic.probability" to EntryValue.StructuredValue("theatron:binary64",
                        JsonParser.parseString("""{"value":"$probability"}"""))), outcomes::add)
                fixture.scheduler.advance(2)
                assertEquals(listOf(ExecutionOutcome.Completed(output)), outcomes)
                assertEquals(0, fixture.host.instanceCount)
                assertEquals(0, fixture.scheduler.pending)
            }
            assertTrue(fixture.diagnostics.isEmpty())
        }
    }

    @Test fun `invalid chance probabilities fail without success and a later invocation recovers`() {
        Fixture(artifact()).use { fixture ->
            for ((index, probability) in listOf("-0.1", "1.0000000001", "NaN", "1.0").withIndex()) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                fixture.host.execute("theatron:logic.chance", "invalid-chance-$index", null, JsonObject(),
                    mapOf("theatron:logic.probability" to EntryValue.StructuredValue("theatron:binary64",
                        JsonObject().apply { addProperty("value", probability) })), outcomes::add)
                fixture.scheduler.advance(2)
                assertEquals(1, outcomes.size)
                if (probability == "1.0") assertEquals(ExecutionOutcome.Completed("yes"), outcomes.single())
                else assertInstanceOf(ExecutionOutcome.Failed::class.java, outcomes.single())
                assertEquals(0, fixture.host.instanceCount)
                assertEquals(0, fixture.scheduler.pending)
            }
        }
    }

    @Test fun `branch selects only the explicit output and leaves no owned work`() {
        val verified = artifact()
        val branch = verified.manifest().getAsJsonArray("entries").single {
            it.asJsonObject.get("id").asString == "theatron:logic.branch"
        }.asJsonObject
        assertEquals("none", branch.getAsJsonObject("lifecycle").get("effect").asString)
        Fixture(verified).use { fixture ->
            for (value in listOf(false, true)) {
                val outcomes = mutableListOf<ExecutionOutcome>()
                fixture.host.execute("theatron:logic.branch", "branch-$value", player, JsonObject(), values("value" to value), outcomes::add)
                fixture.scheduler.advance(2)
                assertEquals(listOf(ExecutionOutcome.Completed(if (value) "yes" else "no")), outcomes)
                assertEquals(0, fixture.host.instanceCount)
                assertEquals(0, fixture.host.pendingJobs)
                assertEquals(0, fixture.scheduler.pending)
            }
            assertTrue(fixture.diagnostics.isEmpty())
        }
    }
    @Test fun `missing inputs and string truthiness are rejected before evaluation`() {
        Fixture(artifact()).use { fixture ->
            for (entry in listOf("all", "any")) {
                // Even a short-circuiting left operand cannot hide a missing right operand.
                for (left in listOf(false, true)) assertThrows(IllegalStateException::class.java) {
                    fixture.host.condition("theatron:logic.$entry", player, JsonObject(), values("left" to left))
                }
            }
            assertThrows(IllegalStateException::class.java) {
                fixture.host.condition("theatron:logic.not", player, JsonObject(), mapOf("theatron:logic.value" to EntryValue.StringValue("true")))
            }
            for (configuration in listOf(JsonObject(), JsonObject().apply { addProperty("value", "true") })) {
                assertThrows(IllegalStateException::class.java) {
                    fixture.host.condition("theatron:logic.boolean", player, configuration, emptyMap())
                }
            }
        }
    }
    @Test fun `logic composes with independent event and message entries in an actual host graph`() {
        for (allowed in listOf(false, true)) {
            val example = LifecycleFixture()
            example.host.close()
            val artifacts = listOf(example.artifact, artifact())
            val loaded = ExtensionLoader.load(artifacts, example.bindings.available())
            val host = GenerationHost(2, loaded, example.scheduler, example.bindings, example.diagnostics::add)
            try {
                val plan = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","branch","message"],"nodes":[
                    {"id":"arrival","entryId":"example:arrival","configuration":{},"execution":[{"output":"out","node":"branch","input":"in"}],"inputs":[]},
                    {"id":"branch","entryId":"theatron:logic.branch","configuration":{},"execution":[{"output":"yes","node":"message","input":"in"}],"inputs":[{"context":"theatron:logic.value","node":"all","output":"result"}]},
                    {"id":"all","entryId":"theatron:logic.all","configuration":{},"execution":[],"inputs":[{"context":"theatron:logic.left","node":"left","output":"result"},{"context":"theatron:logic.right","node":"not","output":"result"}]},
                    {"id":"not","entryId":"theatron:logic.not","configuration":{},"execution":[],"inputs":[{"context":"theatron:logic.value","node":"right","output":"result"}]},
                    {"id":"left","entryId":"theatron:logic.boolean","configuration":{"value":$allowed},"execution":[],"inputs":[]},
                    {"id":"right","entryId":"theatron:logic.boolean","configuration":{"value":false},"execution":[],"inputs":[]},
                    {"id":"message","entryId":"example:message","configuration":{},"execution":[],"inputs":[{"context":"example:welcome_text","node":"welcome","output":"result"}]},
                    {"id":"welcome","entryId":"example:welcome_text","configuration":{},"execution":[],"inputs":[]}
                ]}""").asJsonObject
                val descriptors = artifacts.flatMap { it.manifest().getAsJsonArray("entries").map { it.asJsonObject } }.associateBy { it["id"].asString }
                plan.getAsJsonArray("nodes").forEach { element -> element.asJsonObject.apply {
                    addProperty("revision", 1)
                    addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(descriptors.getValue(get("entryId").asString)))
                } }
                val program = host.prepareGraph("composed", plan)
                program.stage(); program.activate()
                example.emit(player); example.scheduler.advance(10)
                assertEquals(if (allowed) listOf("Welcome, Jason!") else emptyList<String>(), example.messages)
                assertEquals(0, program.occurrenceCount)
                assertEquals(0, host.instanceCount)
                assertTrue(example.diagnostics.isEmpty())
            } finally { host.close() }
            assertTrue(example.listeners.isEmpty())
            assertEquals(0, example.scheduler.pending)
        }
    }
    @Test fun `chance execution branches preserve all any and not short circuit`() {
        data class Case(val mode: String, val left: String, val right: String, val succeeds: Boolean, val fails: Boolean = false)
        val cases = listOf(
            Case("all", "0.0", "NaN", false), Case("any", "1.0", "NaN", true),
            Case("all", "1.0", "NaN", false, true), Case("any", "0.0", "NaN", false, true),
            Case("all", "1.0", "1.0", true), Case("all", "1.0", "0.0", false),
            Case("any", "0.0", "1.0", true), Case("any", "0.0", "0.0", false),
            Case("not", "0.0", "unused", true), Case("not", "1.0", "unused", false))
        for (case in cases) {
            val example = LifecycleFixture()
            example.host.close()
            val artifacts = listOf(example.artifact, artifact())
            val host = GenerationHost(2, ExtensionLoader.load(artifacts, example.bindings.available()),
                example.scheduler, example.bindings, example.diagnostics::add)
            try {
                val next = when (case.mode) {
                    "all" -> """[{"output":"yes","node":"right","input":"in"}]"""
                    "any" -> """[{"output":"yes","node":"message","input":"in"},{"output":"no","node":"right","input":"in"}]"""
                    else -> """[{"output":"no","node":"message","input":"in"}]"""
                }
                val rightNodes = if (case.mode == "not") "" else """
                    {"id":"right","entryId":"theatron:logic.chance","configuration":{},"execution":[{"output":"yes","node":"message","input":"in"}],"inputs":[{"context":"theatron:logic.probability","node":"rightProbability","output":"result"}]},
                    {"id":"rightProbability","entryId":"theatron:logic.binary64","configuration":{"value":"${case.right}"},"execution":[],"inputs":[]},
                """
                val order = if (case.mode == "not") "" else ""","right" """
                val plan = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","left"$order,"message"],"nodes":[
                    {"id":"arrival","entryId":"example:arrival","configuration":{},"execution":[{"output":"out","node":"left","input":"in"}],"inputs":[]},
                    {"id":"left","entryId":"theatron:logic.chance","configuration":{},"execution":$next,"inputs":[{"context":"theatron:logic.probability","node":"leftProbability","output":"result"}]},
                    {"id":"leftProbability","entryId":"theatron:logic.binary64","configuration":{"value":"${case.left}"},"execution":[],"inputs":[]},
                    $rightNodes
                    {"id":"message","entryId":"example:message","configuration":{},"execution":[],"inputs":[{"context":"example:welcome_text","node":"welcome","output":"result"}]},
                    {"id":"welcome","entryId":"example:welcome_text","configuration":{},"execution":[],"inputs":[]}
                ]}""").asJsonObject
                val descriptors = artifacts.flatMap { it.manifest().getAsJsonArray("entries").map { it.asJsonObject } }
                    .associateBy { it["id"].asString }
                plan.getAsJsonArray("nodes").forEach { element -> element.asJsonObject.apply {
                    addProperty("revision", 1)
                    addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(descriptors.getValue(get("entryId").asString)))
                } }
                val program = host.prepareGraph("chance-short-circuit", plan)
                program.stage(); program.activate()
                example.emit(player); example.scheduler.advance(20)
                assertEquals(if (case.succeeds) listOf("Welcome, Jason!") else emptyList<String>(), example.messages, case.toString())
                assertEquals(case.fails, example.diagnostics.isNotEmpty(), case.toString())
                assertEquals(0, program.occurrenceCount)
                assertEquals(0, host.instanceCount)
            } finally { host.close() }
            assertTrue(example.listeners.isEmpty())
            assertEquals(0, example.scheduler.pending)
        }
    }

    @Test fun `flow contract is required and its removal retires the logic generation`() {
        val artifact = artifact()
        assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(artifact), emptySet()) }
        Fixture(artifact).use { fixture ->
            fixture.bindings.revoke(fixture.key.id)
            assertFalse(fixture.host.active)
            assertThrows(IllegalStateException::class.java) {
                fixture.host.condition("theatron:logic.boolean", player, config(true), emptyMap())
            }
            assertEquals(0, fixture.scheduler.pending)
        }
    }
}
