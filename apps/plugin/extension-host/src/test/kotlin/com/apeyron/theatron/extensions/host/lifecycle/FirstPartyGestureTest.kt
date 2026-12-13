package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.gesture.GestureEffectsContract
import com.apeyron.theatron.api.gesture.GestureEffectsContract.Audience
import com.apeyron.theatron.api.gesture.GestureEffectsContract.Playback
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path
import java.util.UUID

class FirstPartyGestureTest {
    @Test fun `verified Gesture entry maps clip audience and playback to the Gesture contract and always continues`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.gestureJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.gestureRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        assertEquals(listOf(mapOf("id" to GestureEffectsContract.CAPABILITY.id(), "version" to GestureEffectsContract.VERSION)),
            artifact.manifest().getAsJsonArray("modules").map { mapOf("id" to it.asJsonObject["id"].asString, "version" to it.asJsonObject["version"].asString) })
        val player = UUID.randomUUID(); val npc = RuntimeResourceReference("theatron:npc", "actor:ada")
        val cases = linkedMapOf(
            """{"clip":"theatron:talk","audience":"private","mode":"loop","durationSeconds":5}""" to
                GestureEffectsContract.Request(player, npc, "theatron:talk", Audience.PRIVATE, Playback.loop(5)),
            """{"clip":"theatron:floss","audience":"nearby","mode":"once"}""" to
                GestureEffectsContract.Request(player, npc, "theatron:floss", Audience.NEARBY, Playback.once()),
            """{"clip":"theatron:backflip","audience":"private","mode":"once"}""" to
                GestureEffectsContract.Request(player, npc, "theatron:backflip", Audience.PRIVATE, Playback.once()),
            """{"clip":"theatron:take_l","audience":"nearby","mode":"loop","durationSeconds":60}""" to
                GestureEffectsContract.Request(player, npc, "theatron:take_l", Audience.NEARBY, Playback.loop(60)),
        )
        for ((configuration, expected) in cases) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val played = mutableListOf<GestureEffectsContract.Request>()
            // The contract reports nothing back: a Gesture nobody can see still lets the Flow continue.
            bindings.provide(ContractKey(GestureEffectsContract.CAPABILITY.id(), GestureEffectsContract.VERSION, GestureEffectsContract::class.java),
                GestureEffectsContract { request -> played.add(request) })
            GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:gesture.play", "effect", player, JsonParser.parseString(configuration).asJsonObject,
                    mapOf("theatron:npc.target" to EntryValue.ReferenceValue(npc.kind(), npc.key())), outcomes::add)
                scheduler.advance(2)
                assertEquals(listOf(expected), played)
                assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
            }
        }
    }
}
