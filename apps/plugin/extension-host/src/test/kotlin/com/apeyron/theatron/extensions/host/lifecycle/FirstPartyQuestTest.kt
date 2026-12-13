package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.Registration
import com.apeyron.theatron.api.quest.QuestEventsContract
import com.apeyron.theatron.api.quest.QuestReadContract
import com.apeyron.theatron.api.quest.QuestRewardContract
import com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery
import com.apeyron.theatron.api.quest.QuestRuntime
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonParser
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.Locale
import java.util.function.Consumer
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class FirstPartyQuestTest {
    @Test fun `verified package reads current Quest status for the exact player and reference`() {
        Fixture().use { f ->
            val player = UUID.randomUUID()
            assertTrue(f.host.condition("theatron:quest.is-active", player, f.config, emptyMap()))
            assertFalse(f.host.condition("theatron:quest.is-completed", player, f.config, emptyMap()))
            f.status = QuestRuntime.Status.COMPLETED
            assertTrue(f.host.condition("theatron:quest.is-completed", player, f.config, emptyMap()))
            assertEquals(List(3) { player to f.ref }, f.reads)
            assertThrows(Exception::class.java) {
                f.host.condition("theatron:quest.is-active", player,
                    JsonParser.parseString("""{"quest":{"kind":"theatron:variable","key":"quest:first"}}""").asJsonObject, emptyMap())
            }
        }
    }

    @Test fun `each event maps its real occurrence and closes its module subscription`() {
        for (kind in QuestEventsContract.Kind.values()) Fixture().use { f ->
            val received = mutableListOf<EventOccurrence>()
            val id = kind.name.lowercase(Locale.ROOT).replace('_', '-')
            val handle = f.host.subscribe("theatron:quest.$id", "quest", f.config, received::add)
            val subscriber = f.subscriptions.single()
            assertEquals(kind, subscriber.kind); assertEquals(f.ref, subscriber.ref)
            val player = UUID.randomUUID()
            val occurrence = QuestEventsContract.Occurrence(kind, player, f.ref, "objective:first", 1, 2, "completion-1")
            subscriber.callback.accept(occurrence); f.scheduler.advance(2)
            assertEquals(player, received.single().playerId)
            val values = received.single().values
            when (kind) {
                QuestEventsContract.Kind.COMPLETED -> assertEquals(mapOf("theatron:quest.completion" to EntryValue.StringValue("completion-1")), values)
                QuestEventsContract.Kind.OBJECTIVE_COMPLETED, QuestEventsContract.Kind.OBJECTIVE_PROGRESSED -> {
                    assertEquals(EntryValue.IntegerValue(2), values["theatron:quest.progress"])
                    assertEquals(EntryValue.StringValue("objective:first"), values["theatron:quest.objective"])
                }
                else -> assertTrue(values.isEmpty())
            }
            handle.close(); assertTrue(f.subscriptions.isEmpty())
            subscriber.callback.accept(occurrence); f.scheduler.advance(2)
            assertEquals(1, received.size)
        }
    }

    @Test fun `module loss retires the actual package and its subscriptions`() {
        Fixture().use { f ->
            f.host.subscribe("theatron:quest.completed", "quest", f.config) {}
            f.bindings.revoke(QuestEventsContract.CAPABILITY.id())
            assertFalse(f.host.active); assertTrue(f.subscriptions.isEmpty())
        }
    }

    @Test fun `reward action awaits durable authorization and refuses rejected outcomes`() {
        for (outcome in QuestCompletionRewardDelivery.DispatchResult.values()) Fixture().use { f ->
            val player = UUID.randomUUID()
            val config = f.config.deepCopy().apply { add("reward", JsonParser.parseString("""{"kind":"theatron:quest-reward","key":"reward:xp"}""")) }
            val outcomes = mutableListOf<ExecutionOutcome>()
            f.host.execute("theatron:quest.reward", "reward", player, config,
                mapOf("theatron:quest.completion" to EntryValue.StringValue("completion-1")), outcomes::add)
            assertTrue(outcomes.isEmpty())
            assertEquals(QuestRewardContract.Request(player, f.ref, "completion-1", RuntimeResourceReference("theatron:quest-reward", "reward:xp")), f.requests.single())
            f.authorization.complete(outcome); f.scheduler.advance(2)
            if (outcome == QuestCompletionRewardDelivery.DispatchResult.REJECTED) assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            else assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
        }
    }

    private class Fixture : AutoCloseable {
        val scheduler = TestScheduler()
        val bindings = ModuleBindings(scheduler)
        val ref = RuntimeResourceReference("theatron:quest", "quest:first")
        val config = JsonParser.parseString("""{"quest":{"kind":"theatron:quest","key":"quest:first"}}""").asJsonObject
        var status = QuestRuntime.Status.ACTIVE
        val reads = mutableListOf<Pair<UUID, RuntimeResourceReference>>()
        data class Subscription(val kind: QuestEventsContract.Kind, val ref: RuntimeResourceReference, val callback: Consumer<QuestEventsContract.Occurrence>)
        val subscriptions = mutableListOf<Subscription>()
        val requests = mutableListOf<QuestRewardContract.Request>()
        val authorization = java.util.concurrent.CompletableFuture<QuestCompletionRewardDelivery.DispatchResult>()
        val host: GenerationHost
        init {
            val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.questJar")),
                JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.questRelease")))).asJsonObject),
                HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
            bindings.provide(ContractKey(QuestReadContract.CAPABILITY.id(), QuestReadContract.VERSION, QuestReadContract::class.java),
                QuestReadContract { player, reference -> reads.add(player to reference); QuestReadContract.Snapshot(status, emptyList()) })
            bindings.provide(ContractKey(QuestEventsContract.CAPABILITY.id(), QuestEventsContract.VERSION, QuestEventsContract::class.java),
                QuestEventsContract { kind, reference, callback ->
                    val sub = Subscription(kind, reference, callback); subscriptions.add(sub)
                    Registration { subscriptions.remove(sub) }
                })
            bindings.provide(ContractKey(QuestRewardContract.CAPABILITY.id(), QuestRewardContract.VERSION, QuestRewardContract::class.java),
                QuestRewardContract { request -> requests.add(request); EffectOperation(UUID.randomUUID(), authorization) })
            bindings.provide(ContractKey(com.apeyron.theatron.api.quest.QuestMutationContract.CAPABILITY.id(), com.apeyron.theatron.api.quest.QuestMutationContract.VERSION,
                com.apeyron.theatron.api.quest.QuestMutationContract::class.java), com.apeyron.theatron.api.quest.QuestMutationContract { error("Unexpected Quest write") })
            host = GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {})
        }
        override fun close() { host.close() }
    }
}
