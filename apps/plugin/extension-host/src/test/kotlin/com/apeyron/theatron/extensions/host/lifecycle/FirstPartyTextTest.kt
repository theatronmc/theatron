package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.host.RuntimeGraphProgram
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer

/** Exercise composed values from independently verified text/player packages, not test registrations. */
class FirstPartyTextTest {
    @Test fun `explicit scalar formatting preserves Boolean and exact numeric representations`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            for ((type, value, expected) in listOf(
                Triple("boolean", EntryValue.BooleanValue(false), "false"),
                Triple("integer", EntryValue.IntegerValue(-9_007_199_254_740_991), "-9007199254740991"),
                Triple("decimal", EntryValue.DecimalValue("999999999999999999.123456789"), "999999999999999999.123456789"))) {
                assertEquals(EntryValue.StringValue(expected), f.host.value("theatron:text.$type", player, JsonObject(), mapOf("theatron:text.scalar" to value)))
            }
            assertThrows(Exception::class.java) { f.host.value("theatron:text.integer", player, JsonObject(), mapOf("theatron:text.scalar" to EntryValue.StringValue("12"))) }
        }
    }
    @Test fun `decimal parsing keeps exact values and rejects malformed text`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            assertEquals(EntryValue.DecimalValue("999999999999999999.12345678"), f.host.value("theatron:text.parse-decimal", player,
                JsonObject(), mapOf("theatron:text.number" to EntryValue.StringValue("999999999999999999.123456780"))))
            for (invalid in listOf("NaN", "Infinity", "1,2", "1e100000", "", "01", " 2"))
                assertThrows(Exception::class.java) { f.host.value("theatron:text.parse-decimal", player, JsonObject(), mapOf("theatron:text.number" to EntryValue.StringValue(invalid))) }
        }
    }
    private class Fixture : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler).also {
            it.providePlayerEffects()
            it.provideUnusedPlayerReads()
        }
        val listeners = linkedSetOf<BiConsumer<UUID, String>>()
        val messages = mutableListOf<Pair<UUID, String>>()
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        val artifacts = listOf("player", "text").map { name -> ArtifactVerifier.verify(
            ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")), JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt())) }
        val entries = artifacts.flatMap { it.manifest().getAsJsonArray("entries").toList() }
            .associate { it.asJsonObject["id"].asString to it.asJsonObject }
        val host: GenerationHost
        init {
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>): Registration {
                    listeners.add(listener); return Registration { listeners.remove(listener) }
                }
                override fun message(playerId: UUID, message: String) { messages.add(playerId to message) }
            })
            host = GenerationHost(1, ExtensionLoader.load(artifacts, bindings.available()), scheduler, bindings, diagnostics::add)
        }
        fun plan(prefix: String = "Hello ", suffix: String = "!"): JsonObject {
            val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["arrival","message"],"nodes":[
                {"id":"arrival","entryId":"theatron:player.join","configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                {"id":"greeting","entryId":"theatron:text.combine","configuration":{},"execution":[],"inputs":[{"context":"theatron:text.second","node":"arrival","output":"name"}]},
                {"id":"suffix","entryId":"theatron:text.literal","configuration":{},"execution":[],"inputs":[]},
                {"id":"complete","entryId":"theatron:text.combine","configuration":{},"execution":[],"inputs":[{"context":"theatron:text.first","node":"greeting","output":"result"},{"context":"theatron:text.second","node":"suffix","output":"result"}]},
                {"id":"message","entryId":"theatron:player.message","configuration":{},"execution":[],"inputs":[{"context":"theatron:player.message_text","node":"complete","output":"result"}]}
            ]}""").asJsonObject
            graph.node("greeting").getAsJsonObject("configuration").addProperty("first", prefix)
            graph.node("suffix").getAsJsonObject("configuration").addProperty("text", suffix)
            for (raw in graph.getAsJsonArray("nodes")) {
                val node = raw.asJsonObject
                node.addProperty("revision", 1)
                node.addProperty("entrySha256", CanonicalJson.digest(entries.getValue(node["entryId"].asString)))
            }
            return graph
        }
        fun start(graph: JsonObject): RuntimeGraphProgram {
            val program = host.prepareGraph("text-story", graph)
            program.stage(); program.activate()
            return program
        }
        override fun close() { host.close() }
    }
    @Test fun `nested composition preserves text and resolves each player's current name`() {
        Fixture().use { f ->
            val graph = f.plan("<red>Hello {name} ", "! 🌍")
            val canonical = CanonicalJson.encode(graph)
            val program = f.start(graph)
            val alice = UUID.randomUUID(); val bob = UUID.randomUUID()
            val listener = f.listeners.single()
            listener.accept(alice, "Alice"); listener.accept(bob, "Bob")
            f.scheduler.advance(10)
            assertEquals(listOf(alice to "<red>Hello {name} Alice! 🌍", bob to "<red>Hello {name} Bob! 🌍"), f.messages)
            assertEquals(canonical, CanonicalJson.encode(graph))
            assertTrue(f.diagnostics.isEmpty()); assertEquals(0, program.occurrenceCount)
            program.close(); listener.accept(alice, "Late"); f.scheduler.advance(5)
            assertEquals(2, f.messages.size); assertTrue(f.listeners.isEmpty()); assertEquals(0, f.scheduler.pending)
        }
    }
    @Test fun `empty text and the exact output budget succeed without implicit separators`() {
        for ((prefix, suffix, name) in listOf(Triple("", "", ""), Triple("x".repeat(4090), "!", "Alice"))) Fixture().use { f ->
            f.start(f.plan(prefix, suffix))
            val player = UUID.randomUUID(); f.listeners.single().accept(player, name); f.scheduler.advance(10)
            assertEquals(listOf(player to prefix + name + suffix), f.messages)
            assertTrue(f.diagnostics.isEmpty())
        }
    }
    @Test fun `overflow fails before downstream effects and a later valid occurrence still executes`() {
        Fixture().use { f ->
            val program = f.start(f.plan("x".repeat(4090), "!"))
            val player = UUID.randomUUID()
            f.listeners.single().accept(player, "TooLong"); f.scheduler.advance(10)
            assertTrue(f.messages.isEmpty()); assertFalse(f.diagnostics.isEmpty()); assertEquals(0, program.occurrenceCount)
            f.listeners.single().accept(player, "Alice"); f.scheduler.advance(10)
            assertEquals(listOf(player to "x".repeat(4090) + "Alice!"), f.messages)
            assertEquals(0, f.host.instanceCount)
        }
    }
    @Test fun `missing and ambiguous value inputs cannot install a story`() {
        Fixture().use { f ->
            for (ambiguous in listOf(false, true)) {
                val graph = f.plan()
                val config = graph.node("greeting").getAsJsonObject("configuration")
                if (ambiguous) config.addProperty("second", "Conflicting source") else config.remove("first")
                assertThrows(IllegalArgumentException::class.java) { f.host.prepareGraph("invalid", graph) }
                assertTrue(f.listeners.isEmpty()); assertTrue(f.messages.isEmpty())
            }
        }
    }
    @Test fun `contract revocation cancels pending composed work`() {
        Fixture().use { f ->
            val program = f.start(f.plan())
            f.listeners.single().accept(UUID.randomUUID(), "Alice")
            f.bindings.revoke("theatron:flow"); f.scheduler.advance(10)
            assertTrue(program.closed); assertTrue(f.messages.isEmpty()); assertTrue(f.listeners.isEmpty())
            assertEquals(0, f.scheduler.pending); assertEquals(0, f.host.pendingJobs)
        }
    }
}

private fun JsonObject.node(id: String) = getAsJsonArray("nodes").map { it.asJsonObject }.single { it["id"].asString == id }
