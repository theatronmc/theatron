package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.flow.GameplayEventSink
import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.function.BiConsumer

class FirstPartyGameplayTest {
    private fun bindEvents(bindings: ModuleBindings, sink: GameplayEventSink = GameplayEventSink { }) {
        bindings.provide(ContractKey(GameplayEventSink.CAPABILITY.id(), GameplayEventSink.VERSION, GameplayEventSink::class.java), sink)
    }

    @Test fun `the real forwarder sends typed values and diagnoses oversized events before ingress`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.gameplayJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.gameplayRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        bindings.provide(ContractKey(FlowExtensionContract.CAPABILITY.id(), FlowExtensionContract.VERSION, FlowExtensionContract::class.java),
            object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>) = Registration {}
                override fun message(playerId: UUID, message: String) {}
            })
        val forwarded = mutableListOf<GameplayEventSink.Occurrence>()
        bindEvents(bindings, GameplayEventSink { forwarded.add(it) })
        GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
            val config = JsonParser.parseString("""{"page":"${"a".repeat(64)}","output":"out","fields":"demo:a,demo:b,demo:c,demo:d"}""").asJsonObject
            val outcomes = mutableListOf<ExecutionOutcome>()
            val fields = mapOf("demo:a" to EntryValue.StringValue("name"), "demo:b" to EntryValue.IntegerValue(9),
                "demo:c" to EntryValue.DecimalValue("2.50"), "demo:d" to EntryValue.BooleanValue(true))
            host.execute("theatron:gameplay.forward-event", "normal", null, config, fields, outcomes::add)
            assertInstanceOf(ExecutionOutcome.Completed::class.java, outcomes.single())
            assertEquals(GameplayEventSink.EXTENSION_EVENT, forwarded.single().eventType())
            assertEquals(9L, forwarded.single().values()["extension.1"])
            assertEquals(java.math.BigDecimal("2.50"), forwarded.single().values()["extension.2"])
            assertEquals(true, forwarded.single().values()["extension.3"])
            host.execute("theatron:gameplay.forward-event", "oversized", null, config,
                fields.mapValues { EntryValue.StringValue("x".repeat(4096)) }, outcomes::add)
            assertEquals("extension.event-value-budget", assertInstanceOf(ExecutionOutcome.Failed::class.java, outcomes.last()).code)
            assertEquals(1, forwarded.size)
        }
    }

    @Test fun `standard graph waits compose eighty minutes and retire all independent pending branches`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.gameplayJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.gameplayRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        for (retire in listOf(false, true)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>) = Registration {}
                override fun message(playerId: UUID, message: String) { error("No message entry in this graph") }
            })
            bindEvents(bindings)
            GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
                val graph = JsonParser.parseString("""{"protocol":1,"scope":"player","nodes":[],"executionOrder":[]}""").asJsonObject
                val entries = artifact.manifest().getAsJsonArray("entries").associate {
                    it.asJsonObject["id"].asString to it.asJsonObject
                }
                fun node(id: String, entry: String, seconds: Int?, successors: List<String>) {
                    val value = com.google.gson.JsonObject().apply {
                        addProperty("id", id); addProperty("entryId", entry); addProperty("revision", 1)
                        addProperty("entrySha256", com.apeyron.theatron.extensions.standard.CanonicalJson.digest(entries.getValue(entry)))
                        add("configuration", com.google.gson.JsonObject().apply { if (seconds != null) addProperty("seconds", seconds) })
                        add("inputs", com.google.gson.JsonArray())
                        add("execution", com.google.gson.JsonArray().apply {
                            successors.forEach { next -> add(JsonParser.parseString("""{"output":"out","node":"$next","input":"in"}""")) }
                        })
                    }
                    graph.getAsJsonArray("nodes").add(value); graph.getAsJsonArray("executionOrder").add(id)
                }
                node("root", "theatron:gameplay.called", null, listOf("long0", "short"))
                for (index in 0 until 16) node("long$index", "theatron:gameplay.wait", 300,
                    if (index == 15) emptyList() else listOf("long${index + 1}"))
                node("short", "theatron:gameplay.wait", 1, emptyList())
                val player = UUID.randomUUID()
                val values = mutableMapOf<String, EntryValue>()
                for (key in listOf("playername", "playeruuid", "worldname", "ownerlabel", "ownerkey"))
                    values["theatron:gameplay.$key"] = EntryValue.StringValue(player.toString())
                for (key in listOf("x", "y", "z")) values["theatron:gameplay.$key"] = EntryValue.IntegerValue(0)
                values["theatron:gameplay.origin"] = EntryValue.StructuredValue(
                    com.apeyron.theatron.api.world.WorldLocation.TYPE_ID,
                    com.apeyron.theatron.api.world.WorldLocation(player, 0.0, 64.0, 0.0, 0f, 0f).toJson())
                val program = host.prepareGraph("long-waits", graph); program.stageForInvocation(); program.activate()
                val result = program.invoke("root", EventOccurrence(player, "out", values)).toCompletableFuture()
                scheduler.advance(100)
                assertFalse(result.isDone, "Completed short sibling must not complete the long branch")
                if (retire) host.retirePlayer(player)
                scheduler.advance(95899)
                if (!retire) assertFalse(result.isDone, "Sixteen five-minute waits must not complete before eighty minutes")
                scheduler.advance(100)
                assertEquals(!retire, result.join())
                assertEquals(0, program.occurrenceCount); assertEquals(0, host.instanceCount)
                assertEquals(0, host.ownedResources); assertEquals(0, scheduler.pending)
                program.close()
            }
        }
    }

    @Test fun `captured server values retain exact types without inventing a player`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.gameplayJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.gameplayRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
            override fun onJoin(listener: BiConsumer<UUID, String>) = Registration {}
            override fun message(playerId: UUID, message: String) {}
        })
        bindEvents(bindings)
        GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
            val data = com.apeyron.theatron.api.flow.GameplayEventData.capture(mapOf(
                "event.amount" to 9007199254740991L, "event.price" to java.math.BigDecimal("999999999999999999.00000002"),
                "event.enabled" to true, "event.name" to "Server"), null)
            val values = mapOf("theatron:gameplay.event" to EntryValue.StructuredValue(com.apeyron.theatron.api.flow.GameplayEventData.TYPE_ID, data))
            fun config(key: String) = JsonParser.parseString("{\"key\":\"$key\"}").asJsonObject
            assertEquals(EntryValue.IntegerValue(9007199254740991L), host.value("theatron:gameplay.event-integer", null, config("event.amount"), values))
            assertEquals(EntryValue.DecimalValue("999999999999999999.00000002"), host.value("theatron:gameplay.event-decimal", null, config("event.price"), values))
            assertTrue(host.condition("theatron:gameplay.event-boolean", null, config("event.enabled"), values))
            assertEquals(EntryValue.StringValue("true"), host.value("theatron:gameplay.event-text", null, config("event.enabled"), values))
            assertThrows(IllegalStateException::class.java) { host.value("theatron:gameplay.event-integer", null, config("event.name"), values) }
            assertThrows(IllegalStateException::class.java) { host.value("theatron:gameplay.event-string", null, config("player.name"), values) }
            assertThrows(IllegalStateException::class.java) { host.value("theatron:gameplay.event-location", null, com.google.gson.JsonObject(), values) }
        }
    }

    @Test fun `zero and five minute waits honor bounds and all retirement paths`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.gameplayJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.gameplayRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        for (retire in listOf("none", "player", "provider", "generation", "handle")) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            bindings.provide(ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java), object : FlowExtensionContract {
                override fun onJoin(listener: BiConsumer<UUID, String>) = Registration {}
                override fun message(playerId: UUID, message: String) {}
            })
            bindEvents(bindings)
            GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
                val immediate = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:gameplay.wait", "zero", null,
                    JsonParser.parseString("""{"seconds":0}""").asJsonObject, emptyMap(), immediate::add)
                assertEquals(listOf(ExecutionOutcome.Completed("out")), immediate)
                assertEquals(0, scheduler.pending, "Zero wait must not schedule a pause")
                assertEquals(0, host.instanceCount)
                for (seconds in listOf("-1", "301", "1.5")) {
                    assertThrows(IllegalArgumentException::class.java) {
                        host.execute("theatron:gameplay.wait", "invalid", null,
                            JsonParser.parseString("""{"seconds":$seconds}""").asJsonObject, emptyMap(), immediate::add)
                    }
                }
                assertEquals(listOf(ExecutionOutcome.Completed("out")), immediate)
                assertEquals(0, scheduler.pending)
                val outcomes = mutableListOf<ExecutionOutcome>()
                val player = UUID.randomUUID()
                val handle = host.execute("theatron:gameplay.wait", "delay", player, JsonParser.parseString("""{"seconds":300}""").asJsonObject, emptyMap(), outcomes::add)
                scheduler.advance(5999); assertTrue(outcomes.isEmpty())
                when (retire) {
                    "player" -> host.retirePlayer(player)
                    "provider" -> bindings.revoke("theatron:flow")
                    "generation" -> host.close()
                    "handle" -> handle.close()
                }
                scheduler.advance(2)
                val expected = if (retire == "none") listOf(ExecutionOutcome.Completed("out")) else emptyList()
                assertEquals(expected, outcomes, retire)
                scheduler.advance(100)
                assertEquals(expected, outcomes, retire)
                assertEquals(0, host.instanceCount)
                assertEquals(0, host.ownedResources)
                assertEquals(0, scheduler.pending)
            }
        }
    }
}
