package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Kind
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Occurrence
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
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
import java.util.function.Consumer

class FirstPartyBlocksTest {
    private val position = com.apeyron.theatron.api.world.BlockPosition(UUID.randomUUID(), -1, 70, 2)
    private class Fixture : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler).also {
            it.providePlayerEffects()
            it.provideUnusedPlayerReads()
        }
        val listeners = linkedMapOf<Kind, MutableList<Consumer<Occurrence>>>()
        val messages = mutableListOf<Pair<UUID, String>>()
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        private fun artifact(name: String) = ArtifactVerifier.verify(
            ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")), JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        val blocks = artifact("blocks")
        val player = artifact("player")
        val entries = listOf(blocks, player).flatMap { it.manifest().getAsJsonArray("entries").map { node -> node.asJsonObject } }.associateBy { it["id"].asString }
        val host: GenerationHost
        init {
            bindings.provide(ContractKey("theatron:block-events", BlockEventsExtensionContract.VERSION, BlockEventsExtensionContract::class.java), BlockEventsExtensionContract { kind, callback ->
                listeners.getOrPut(kind) { mutableListOf() }.add(callback)
                Registration { listeners[kind]?.remove(callback) }
            })
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>): Registration = error("Block graphs must not acquire join subscriptions")
                override fun message(playerId: UUID, message: String) { messages.add(playerId to message) }
            })
            host = GenerationHost(1, ExtensionLoader.load(listOf(blocks, player), bindings.available()), scheduler, bindings, diagnostics::add)
        }
        fun plan(kind: Kind): JsonObject {
            val entry = if (kind == Kind.BREAK) "break" else "place"
            val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["event","message"],"nodes":[
                {"id":"event","entryId":"theatron:blocks.$entry","revision":1,"configuration":{},"execution":[{"output":"out","node":"message","input":"in"}],"inputs":[]},
                {"id":"message","entryId":"theatron:player.message","revision":1,"configuration":{},"execution":[],"inputs":[{"context":"theatron:player.message_text","node":"event","output":"block"}]}
            ]}""").asJsonObject
            for (node in graph.getAsJsonArray("nodes")) node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(entries.getValue(node.asJsonObject["entryId"].asString)))
            return graph
        }
        fun emit(occurrence: Occurrence) { listeners[occurrence.kind()]?.toList()?.forEach { it.accept(occurrence) } }
        fun listenerCount() = listeners.values.sumOf { it.size }
        override fun close() { host.close() }
    }

    @Test fun `verified block package composes event material with another package and isolates players`() {
        Fixture().use { fixture ->
            assertEquals(4, fixture.blocks.manifest().getAsJsonArray("entries").size())
            val alice = UUID.randomUUID(); val bob = UUID.randomUUID()
            for (kind in listOf(Kind.BREAK, Kind.PLACE)) {
                val graph = fixture.plan(kind)
                val before = CanonicalJson.encode(graph)
                val program = fixture.host.prepareGraph("blocks-${kind.name}", graph)
                assertEquals(0, fixture.listenerCount())
                program.stage()
                fixture.emit(Occurrence(kind, alice, "minecraft:bedrock", position))
                fixture.scheduler.advance(2)
                val beforeActivation = fixture.messages.size
                program.activate()
                assertEquals(1, fixture.listenerCount())
                fixture.emit(Occurrence(kind, alice, "minecraft:stone", position))
                fixture.emit(Occurrence(kind, bob, "minecraft:dirt", position))
                fixture.emit(Occurrence(if (kind == Kind.BREAK) Kind.PLACE else Kind.BREAK, alice, "minecraft:gold_block", position))
                fixture.scheduler.advance(10)
                assertEquals(listOf(alice to "minecraft:stone", bob to "minecraft:dirt"), fixture.messages.drop(beforeActivation))
                assertEquals(before, CanonicalJson.encode(graph))
                assertEquals(0, program.occurrenceCount)
                assertEquals(0, fixture.host.instanceCount)
                program.close()
                assertEquals(0, fixture.listenerCount())
            }
            assertEquals(4, fixture.messages.size)
            assertTrue(fixture.diagnostics.isEmpty())
            assertEquals(0, fixture.scheduler.pending)
        }
    }

    @Test fun `provider loss revokes subscriptions and fences already captured callbacks`() {
        Fixture().use { fixture ->
            val program = fixture.host.prepareGraph("blocks", fixture.plan(Kind.BREAK))
            program.stage(); program.activate()
            val callback = fixture.listeners.getValue(Kind.BREAK).single()
            fixture.bindings.revoke("theatron:block-events")
            callback.accept(Occurrence(Kind.BREAK, UUID.randomUUID(), "minecraft:stone", position))
            fixture.scheduler.advance(10)
            assertFalse(fixture.host.active)
            assertTrue(program.closed)
            assertEquals(0, fixture.listenerCount())
            assertTrue(fixture.messages.isEmpty())
            assertEquals(0, fixture.host.pendingJobs)
            assertEquals(0, fixture.scheduler.pending)
        }
    }

    @Test fun `missing block provider and undeclared configuration cannot acquire an event source`() {
        Fixture().use { fixture ->
            val graph = fixture.plan(Kind.PLACE)
            graph.getAsJsonArray("nodes")[0].asJsonObject.getAsJsonObject("configuration").addProperty("blockKey", "minecraft:stone")
            assertThrows(IllegalArgumentException::class.java) { fixture.host.prepareGraph("invalid", graph) }
            assertEquals(0, fixture.listenerCount())
            val absent = ModuleBindings(fixture.scheduler)
            assertThrows(IllegalArgumentException::class.java) { ExtensionLoader.load(listOf(fixture.blocks), absent.available()) }
            assertEquals(0, fixture.listenerCount())
        }
    }
    @Test fun `verified event positions feed all coordinate axes without losing world identity`() {
        Fixture().use { fixture ->
            val player = UUID.randomUUID()
            var received: EventOccurrence? = null
            fixture.host.subscribe("theatron:blocks.break", "position-test", JsonObject()) { received = it }
            fixture.emit(Occurrence(Kind.BREAK, player, "minecraft:stone", position))
            fixture.scheduler.advance()
            val value = received!!.values.getValue("theatron:blocks.position") as EntryValue.StructuredValue
            assertEquals(position.worldId().toString(), value.value.asJsonObject["worldId"].asString)
            for ((axis, expected) in mapOf("x" to -1L, "y" to 70L, "z" to 2L)) {
                val output = fixture.host.value("theatron:blocks.coordinate", player, JsonObject().apply { addProperty("axis", axis) }, mapOf("theatron:blocks.position" to value))
                assertEquals(EntryValue.IntegerValue(expected), output)
            }
            val invalid = JsonObject().apply { addProperty("axis", "worldId") }
            assertThrows(IllegalStateException::class.java) {
                fixture.host.value("theatron:blocks.coordinate", player, invalid, mapOf("theatron:blocks.position" to value))
            }
            assertEquals("evaluation.failed", fixture.diagnostics.single().code)
        }
    }
    @Test fun `coordinate input rejects forged shape and missing position before evaluation`() {
        Fixture().use { fixture ->
            val settings = JsonObject().apply { addProperty("axis", "x") }
            val wrong = EntryValue.StructuredValue(com.apeyron.theatron.api.world.BlockPosition.TYPE_ID, position.toJson().apply { addProperty("x", 2147483648L) })
            for (values in listOf(emptyMap(), mapOf("theatron:blocks.position" to wrong))) {
                assertThrows(IllegalStateException::class.java) { fixture.host.value("theatron:blocks.coordinate", UUID.randomUUID(), settings, values) }
            }
            assertEquals(0, fixture.host.instanceCount)
            assertEquals(0, fixture.listenerCount())
        }
    }

    @Test fun `click selector acquires exactly one matching source and retains typed position`() {
        Fixture().use { fixture ->
            val player = UUID.randomUUID()
            for ((click, kind) in mapOf("left" to Kind.LEFT_CLICK, "right" to Kind.RIGHT_CLICK)) {
                val received = mutableListOf<EventOccurrence>()
                val subscription = fixture.host.subscribe("theatron:blocks.click", "click-$click", JsonObject().apply { addProperty("click", click) }, received::add)
                assertEquals(1, fixture.listenerCount())
                for (candidate in Kind.entries) fixture.emit(Occurrence(candidate, player, "minecraft:stone", position))
                fixture.scheduler.advance()
                assertEquals(1, received.size, kind.name)
                assertEquals(player, received.single().playerId)
                assertEquals(position.toJson(), (received.single().values["theatron:blocks.position"] as EntryValue.StructuredValue).value)
                subscription.close()
                assertEquals(0, fixture.listenerCount())
            }
            assertThrows(IllegalArgumentException::class.java) {
                fixture.host.subscribe("theatron:blocks.click", "invalid", JsonObject().apply { addProperty("click", "both") }) { }
            }
            assertEquals(0, fixture.listenerCount())
        }
    }

}
