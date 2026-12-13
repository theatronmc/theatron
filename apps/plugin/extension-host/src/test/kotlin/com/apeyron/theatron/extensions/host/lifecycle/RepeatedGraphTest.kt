package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer

class RepeatedGraphTest {
    private class Fixture(executorOverride: BehaviorExecutor? = null) : AutoCloseable {
        val player = UUID.randomUUID()
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val messages = mutableListOf<String>()
        val diagnostics = mutableListOf<RuntimeDiagnostic>()
        val host: GenerationHost
        val descriptors: Map<String, com.google.gson.JsonObject>
        init {
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>) = Registration {}
                override fun message(playerId: UUID, message: String) { messages.add(message) }
            })
            bindings.providePlayerEffects()
            bindings.provideUnusedPlayerReads()
            val artifacts = listOf("logic", "text", "player").map { name ->
                ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
                    JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
                    HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
            }
            descriptors = artifacts.flatMap { it.manifest().getAsJsonArray("entries").map { it.asJsonObject } }.associateBy { it["id"].asString }
            val loaded = ExtensionLoader.load(artifacts, bindings.available()).map {
                if (executorOverride != null && it.entries.containsKey("theatron:logic.repeat"))
                    LoadedExtension(it.artifact, it.entries + ("theatron:logic.repeat" to RegisteredEntry.Behavior("theatron:logic.repeat", executorOverride)), it.runtime) else it
            }
            host = GenerationHost(1, loaded, scheduler, bindings, diagnostics::add)
        }
        fun program(count: Int = 3, interval: String = "0.05", scope: String = "player") = host.prepareGraph("repeat", JsonParser.parseString("""{
            "protocol":1,"scope":"$scope","executionOrder":["start","repeat","done","message"],"nodes":[
            {"id":"start","entryId":"theatron:logic.called","revision":1,"configuration":{},"inputs":[],"execution":[{"output":"out","node":"repeat","input":"in"}]},
            {"id":"repeat","entryId":"theatron:logic.repeat","revision":1,"configuration":{"count":$count,"intervalSeconds":"$interval"},"inputs":[],"execution":[{"output":"each","node":"message","input":"in"},{"output":"done","node":"done","input":"in"}]},
            {"id":"text","entryId":"theatron:text.integer","revision":1,"configuration":{},"inputs":[{"context":"theatron:text.scalar","node":"repeat","output":"iteration"}],"execution":[]},
            {"id":"message","entryId":"theatron:player.message","revision":1,"configuration":{},"inputs":[{"context":"theatron:player.message_text","node":"text","output":"result"}],"execution":[]},
            {"id":"done","entryId":"theatron:player.message","revision":1,"configuration":{"message":"done"},"inputs":[],"execution":[]}
        ]}""").asJsonObject.apply {
            getAsJsonArray("nodes").forEach { node -> node.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(descriptors.getValue(node.asJsonObject["entryId"].asString))) }
        }).also { it.stageForInvocation(); it.activate() }
        override fun close() { host.close(); scheduler.advance(2) }
    }
    @Test fun `each emission has isolated iteration values and completes once`() = Fixture().use { f ->
        val program = f.program()
        val result = program.invoke("start", EventOccurrence(f.player, "out", emptyMap())).toCompletableFuture()
        f.scheduler.advance(30)
        assertTrue(result.join())
        assertEquals(listOf("1", "2", "3"), f.messages.filter { it != "done" })
        assertEquals(1, f.messages.count { it == "done" })
        assertEquals(0, program.occurrenceCount); assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources)
        program.close()
    }
    @Test fun `retirement cancels all remaining repetitions and their timer`() {
        for (playerExit in listOf(true, false)) Fixture().use { f ->
            val program = f.program(interval = "1")
            val result = program.invoke("start", EventOccurrence(f.player, "out", emptyMap())).toCompletableFuture()
            f.scheduler.advance(8); assertEquals(listOf("1"), f.messages)
            if (playerExit) f.host.retirePlayer(f.player) else program.close()
            f.scheduler.advance(100)
            assertFalse(result.join()); assertEquals(listOf("1"), f.messages)
            assertEquals(0, f.host.instanceCount); assertEquals(0, f.host.ownedResources); assertEquals(0, f.scheduler.pending)
            program.close()
        }
    }
    @Test fun `server-scoped repetition survives an attributed player leaving`() = Fixture().use { f ->
        val program = f.program(interval = "1", scope = "server")
        val result = program.invoke("start", EventOccurrence(f.player, "out", emptyMap())).toCompletableFuture()
        f.scheduler.advance(8); f.host.retirePlayer(f.player); f.scheduler.advance(100)
        assertTrue(result.join()); assertEquals(listOf("1", "2", "3"), f.messages.filter { it != "done" })
        program.close()
    }
    @Test fun `host rejects emission floods and undeclared outputs`() {
        for (badOutput in listOf(false, true)) Fixture(BehaviorExecutor { context ->
            for (i in 1..65) context.emit(if (badOutput) "undeclared" else "each", mapOf("theatron:logic.iteration" to EntryValue.IntegerValue(i.toLong())))
            ExecutionOutcome.Completed(null)
        }).use { f ->
            val program = f.program(); val result = program.invoke("start", EventOccurrence(f.player, "out", emptyMap())).toCompletableFuture()
            f.scheduler.advance(300)
            assertFalse(result.join()); assertEquals(if (badOutput) 0 else 64, f.messages.size)
            assertTrue(f.diagnostics.any { it.code == "execution.failed" }); assertEquals(0, f.host.instanceCount)
            program.close()
        }
    }
    @Test fun `journal identities distinguish repetitions and completed effects do not replay`() = Fixture().use { f ->
        val saved = mutableMapOf<String, com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission.Replay>()
        val admissions = mutableMapOf<String, String>()
        val journal = object : com.apeyron.theatron.extensions.sdk.host.InvocationJournal {
            override fun begin(stepId: String, nodeId: String): java.util.concurrent.CompletionStage<com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission> {
                assertEquals(nodeId, admissions.getOrPut(stepId) { nodeId })
                return java.util.concurrent.CompletableFuture.completedFuture(saved[stepId]
                    ?: com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission.Execute)
            }
            override fun complete(stepId: String, outcome: ExecutionOutcome.Completed, inputs: Map<String, EntryValue>): java.util.concurrent.CompletionStage<Boolean> {
                saved[stepId] = com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission.Replay(outcome, inputs)
                return java.util.concurrent.CompletableFuture.completedFuture(true)
            }
        }
        val program = f.program()
        val first = program.invoke("start", EventOccurrence(f.player, "out", emptyMap()), journal).toCompletableFuture()
        f.scheduler.advance(100); assertTrue(first.join())
        assertEquals(3, admissions.values.count { it == "message" })
        val messages = f.messages.toList()
        val replay = program.invoke("start", EventOccurrence(f.player, "out", emptyMap()), journal).toCompletableFuture()
        f.scheduler.advance(100); assertTrue(replay.join()); assertEquals(messages, f.messages)
        program.close()
    }
    @Test fun `configuration cannot request infinite zero delay or oversized repetitions`() = Fixture().use { f ->
        for ((count, interval) in listOf(0 to "1", 65 to "1", 3 to "0", 3 to "10.1")) {
            assertThrows(IllegalArgumentException::class.java) { f.program(count, interval) }
        }
    }
}
