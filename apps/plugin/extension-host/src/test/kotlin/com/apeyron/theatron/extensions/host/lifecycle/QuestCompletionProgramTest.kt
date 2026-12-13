package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.player.PlayerEffectsContract
import com.apeyron.theatron.api.quest.*
import com.apeyron.theatron.api.story.StoryState
import com.apeyron.theatron.api.story.StoryValues
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.CompletableFuture

class QuestCompletionProgramTest {
    @Test fun `cloud compiled Quest runs all ten actions with exact context and waits for reward authorization`() {
        val fixture = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"), "quest-completion-program-v1.json"))).asJsonObject
        val effects = mutableListOf<PlayerEffectsContract.Request>()
        val rewards = mutableListOf<QuestRewardContract.Request>()
        val changes = mutableListOf<QuestMutationContract.Request>()
        val authorization = CompletableFuture<QuestCompletionRewardDelivery.DispatchResult>()
        FirstPartyStoryFixture(listOf("quest"), configurePlayerEffects = { bindings ->
            bindings.providePlayerEffects { request ->
                effects.add(request); EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(PlayerEffectsContract.Result.APPLIED))
            }
        }) { bindings ->
            bindings.provide(ContractKey(QuestMutationContract.CAPABILITY.id(), QuestMutationContract.VERSION, QuestMutationContract::class.java),
                QuestMutationContract { request -> changes.add(request); EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(true)) })
            bindings.provide(ContractKey(QuestReadContract.CAPABILITY.id(), QuestReadContract.VERSION, QuestReadContract::class.java),
                QuestReadContract { _, _ -> error("Completion actions do not re-read the Quest status") })
            bindings.provide(ContractKey(QuestEventsContract.CAPABILITY.id(), QuestEventsContract.VERSION, QuestEventsContract::class.java),
                QuestEventsContract { _, _, _ -> error("Module invocation must not subscribe to a second completion event") })
            bindings.provide(ContractKey(QuestRewardContract.CAPABILITY.id(), QuestRewardContract.VERSION, QuestRewardContract::class.java),
                QuestRewardContract { request -> rewards.add(request); EffectOperation(UUID.randomUUID(), authorization) })
        }.use { f ->
            val player = UUID.randomUUID()
            val origin = WorldLocation(UUID.randomUUID(), 1.25, 64.5, -2.75, 90f, -12f)
            f.values[player to "story:score"] = StoryValues.IntegerValue(2)
            f.writeCompletion.complete(StoryState.MutationResult(true, false, 1))
            val values = mapOf(
                "player_name" to "Alice", "player_uuid" to player.toString(), "world_name" to "world",
                "x" to "1", "y" to "64", "z" to "-3", "key" to "quest:first", "completion" to "completion-1"
            ).mapKeys { "theatron:quest.${it.key}" }.mapValues { EntryValue.StringValue(it.value) } +
                ("theatron:quest.origin" to EntryValue.StructuredValue(WorldLocation.TYPE_ID, origin.toJson()))
            val program = f.host.prepareGraph("quest-completion", fixture.getAsJsonObject("compiled"))
            program.stageForInvocation(); program.activate()
            val result = program.invoke("called", EventOccurrence(player, "out", values)).toCompletableFuture()
            f.scheduler.advance(100)
            assertFalse(result.isDone); assertEquals(1, rewards.size); assertTrue(effects.isEmpty()); assertTrue(f.messages.isEmpty())
            authorization.complete(QuestCompletionRewardDelivery.DispatchResult.ACCEPTED)
            f.scheduler.advance(200)
            assertTrue(f.diagnostics.all { it.code == "effect.submitted" }, f.diagnostics.toString()); assertTrue(result.join())
            assertEquals(2, rewards.size)
            assertTrue(rewards.all { it.playerId() == player && it.completionId() == "completion-1" })
            assertEquals(listOf(player to "Hello Alice, 2!"), f.messages)
            assertEquals("write", changes.single().actionKey()); assertEquals("story:done", changes.single().variable().key())
            assertEquals("completion-1", changes.single().completionId())
            assertEquals(6, effects.size)
            assertEquals("say Alice completed quest:first", (effects[0] as PlayerEffectsContract.Command).command())
            assertEquals(2, (effects[1] as PlayerEffectsContract.Item).amount())
            assertEquals(3, (effects[2] as PlayerEffectsContract.Experience).amount())
            assertInstanceOf(PlayerEffectsContract.Potion::class.java, effects[3])
            assertEquals(2f, (effects[4] as PlayerEffectsContract.Sound).volume())
            assertEquals(1f, (effects[4] as PlayerEffectsContract.Sound).pitch())
            assertEquals(origin, (effects[5] as PlayerEffectsContract.TeleportLocation).location())
        }
    }
}
