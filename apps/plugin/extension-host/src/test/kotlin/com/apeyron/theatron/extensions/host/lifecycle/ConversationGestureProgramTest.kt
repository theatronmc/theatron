package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.conversation.ConversationEffectsContract
import com.apeyron.theatron.api.gesture.GestureEffectsContract
import com.apeyron.theatron.api.gesture.GestureEffectsContract.Audience
import com.apeyron.theatron.api.gesture.GestureEffectsContract.Playback
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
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
import java.util.concurrent.CompletableFuture

/** Sprint 139.5: a Conversation Gesture program, exactly as the engine compiles it, on the verified packages. */
class ConversationGestureProgramTest {
    private fun artifact(name: String) = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")),
        JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject),
        HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
    private fun entry(artifact: VerifiedArtifact, id: String) =
        artifact.manifest().getAsJsonArray("entries").map { it.asJsonObject }.single { it["id"].asString == id }

    @Test fun `speaker start entry carries the NPC Flow owner context unchanged`() {
        val speaker = entry(artifact("conversation"), "theatron:conversation.speaker-called")
        val owner = entry(artifact("gameplay"), "theatron:gameplay.npc-called")
        fun npcPort(entry: JsonObject) = entry.getAsJsonArray("ports").single { it.asJsonObject["id"].asString == "npc" }
        fun npcContext(entry: JsonObject) = entry.getAsJsonArray("produces").single { it.asJsonObject["key"].asString == "theatron:gameplay.npc" }
        assertEquals(npcPort(owner), npcPort(speaker))
        assertEquals(npcContext(owner), npcContext(speaker))
        assertEquals(listOf("npc", "out"), speaker.getAsJsonArray("ports").map { it.asJsonObject["id"].asString }.sorted())
        assertEquals(1, speaker.getAsJsonArray("produces").size())
        assertEquals(listOf("player"), speaker.getAsJsonArray("scopes").map { it.asString })
    }

    @Test fun `compiled Conversation Gesture admits and plays privately on the session speaker`() {
        val artifacts = listOf(artifact("conversation"), artifact("gesture"))
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        val diagnostics = mutableListOf<RuntimeDiagnostic>(); val played = mutableListOf<GestureEffectsContract.Request>()
        bindings.provide(ContractKey(ConversationEffectsContract.CAPABILITY.id(), ConversationEffectsContract.VERSION, ConversationEffectsContract::class.java),
            ConversationEffectsContract { EffectOperation(UUID.randomUUID(), CompletableFuture()) })
        bindings.provide(ContractKey(GestureEffectsContract.CAPABILITY.id(), GestureEffectsContract.VERSION, GestureEffectsContract::class.java),
            GestureEffectsContract { request -> played.add(request) })
        GenerationHost(1, ExtensionLoader.load(artifacts, bindings.available()), scheduler, bindings, diagnostics::add).use { host ->
            val called = "called" + "b".repeat(24); val action = "action" + "b".repeat(24)
            // The engine's shape: speaker-called.out -> gesture.play.in and speaker-called.npc -> gesture.play.npc.
            val plan = JsonParser.parseString("""{"protocol":1,"scope":"player","executionOrder":["$called","$action"],"nodes":[
                {"id":"$action","entryId":"theatron:gesture.play","revision":1,"configuration":{"clip":"theatron:backflip","audience":"private","mode":"once"},
                 "execution":[],"inputs":[{"context":"theatron:npc.target","node":"$called","output":"npc"}]},
                {"id":"$called","entryId":"theatron:conversation.speaker-called","revision":1,"configuration":{},
                 "execution":[{"output":"out","node":"$action","input":"in"}],"inputs":[]}
            ]}""").asJsonObject
            val descriptors = artifacts.flatMap { it.manifest().getAsJsonArray("entries").map { it.asJsonObject } }.associateBy { it["id"].asString }
            plan.getAsJsonArray("nodes").forEach { it.asJsonObject.addProperty("entrySha256", CanonicalJson.digest(descriptors.getValue(it.asJsonObject["entryId"].asString))) }
            val player = UUID.randomUUID()
            fun call(values: Map<String, EntryValue>): Boolean {
                val program = host.prepareGraph("call:" + UUID.randomUUID(), plan.deepCopy())
                program.stageForInvocation(); program.activate()
                val result = program.invoke(called, EventOccurrence(player, "out", values)).toCompletableFuture()
                scheduler.advance(2); assertTrue(result.isDone); program.close()
                return result.join()
            }
            assertTrue(call(mapOf("theatron:gameplay.npc" to EntryValue.ReferenceValue("theatron:npc", "actor:ada"))))
            assertEquals(listOf(GestureEffectsContract.Request(player, RuntimeResourceReference("theatron:npc", "actor:ada"),
                "theatron:backflip", Audience.PRIVATE, Playback.once())), played)
            assertTrue(diagnostics.isEmpty())
            // The root declares the speaker: a call without it is refused before the Gesture is requested.
            assertFalse(call(emptyMap()))
            assertEquals(1, played.size)
            assertEquals(listOf("graph.admission-failed"), diagnostics.map { it.code })
        }
    }
}
