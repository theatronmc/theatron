package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.conversation.ConversationEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID
import java.util.concurrent.CompletableFuture

class FirstPartyConversationTest {
    @Test fun `verified conversation entry waits and stops on interruption or refusal`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.conversationJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.conversationRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        for (result in ConversationEffectsContract.Result.entries) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val submitted = mutableListOf<ConversationEffectsContract.Request>(); val completion = CompletableFuture<ConversationEffectsContract.Result>()
            bindings.provide(ContractKey(ConversationEffectsContract.CAPABILITY.id(), ConversationEffectsContract.VERSION, ConversationEffectsContract::class.java),
                ConversationEffectsContract { request -> submitted.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID(); val location = WorldLocation(UUID.randomUUID(), 1.5, 65.0, -3.5, 90f, 0f)
                val values = mapOf("theatron:conversation.location" to EntryValue.StructuredValue(WorldLocation.TYPE_ID, location.toJson()),
                    "theatron:conversation.speaker" to EntryValue.StringValue("Ada"))
                val config = JsonParser.parseString("""{"conversation":{"kind":"theatron:conversation","key":"welcome"},"anchorKey":"actor:ada"}""").asJsonObject
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:conversation.open", "effect", player, config, values, outcomes::add)
                assertEquals(player, submitted.single().playerId()); assertEquals(location, submitted.single().location()); assertTrue(outcomes.isEmpty())
                assertEquals("welcome", submitted.single().conversation().key()); assertEquals("Ada", submitted.single().speaker())
                scheduler.advance(6000); assertTrue(outcomes.isEmpty())
                completion.complete(result); scheduler.advance(2)
                if (result == ConversationEffectsContract.Result.COMPLETED) assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
                else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            }
        }
    }
}
