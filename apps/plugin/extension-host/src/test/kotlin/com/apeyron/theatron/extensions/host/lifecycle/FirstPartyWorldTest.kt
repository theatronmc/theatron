package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.world.WorldEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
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
import java.util.concurrent.CompletableFuture

class FirstPartyWorldTest {
    @Test fun `verified spatial effects retain captured location and await acknowledgement`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.worldJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.worldRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        for (id in listOf("visual-lightning", "particles")) for (accepted in listOf(true, false))
            for (particle in if (id == "particles") listOf("FLAME", "flame", "minecraft:flame",
                "other:flame", "minecraft:", "minecraft:minecraft:flame") else listOf("FLAME")) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            bindings.worldReads { java.util.Optional.empty() }
            bindings.unusedEntityEffects()
            val submitted = mutableListOf<WorldEffectsContract.Request>(); val completion = CompletableFuture<WorldEffectsContract.Result>()
            bindings.provide(ContractKey(WorldEffectsContract.CAPABILITY.id(), WorldEffectsContract.VERSION, WorldEffectsContract::class.java),
                WorldEffectsContract { request -> submitted.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
                val player = UUID.randomUUID(); val location = WorldLocation(UUID.randomUUID(), 1.5, 65.0, -3.5, 90f, 0f)
                val values = mutableMapOf<String, EntryValue>("theatron:world.location" to EntryValue.StructuredValue(WorldLocation.TYPE_ID, location.toJson()))
                if (id == "particles") { values["theatron:world.particle"] = EntryValue.StringValue(particle); values["theatron:world.count"] = EntryValue.IntegerValue(20) }
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:world.$id", "effect", player, JsonObject(), values, outcomes::add)
                if (particle in listOf("other:flame", "minecraft:", "minecraft:minecraft:flame")) {
                    scheduler.advance(2)
                    assertTrue(submitted.isEmpty(), particle)
                    assertTrue(outcomes.single() is ExecutionOutcome.Failed, particle)
                    return@use
                }
                assertEquals(player, submitted.single().playerId()); assertEquals(location, submitted.single().location()); assertTrue(outcomes.isEmpty())
                if (id == "particles") assertEquals(WorldEffectsContract.Particles(player, location,
                    if (particle == "minecraft:flame") "flame" else particle, 20), submitted.single())
                completion.complete(if (accepted) WorldEffectsContract.Result.APPLIED else WorldEffectsContract.Result.REJECTED); scheduler.advance(2)
                if (accepted) assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
                else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            }
        }
    }
}

internal fun ModuleBindings.unusedEntityEffects() {
    val key = ContractKey(com.apeyron.theatron.api.world.WorldEntityEffectsContract.CAPABILITY.id(),
        com.apeyron.theatron.api.world.WorldEntityEffectsContract.VERSION, com.apeyron.theatron.api.world.WorldEntityEffectsContract::class.java)
    provide(key, object : com.apeyron.theatron.api.world.WorldEntityEffectsContract {
        override fun submit(request: com.apeyron.theatron.api.world.WorldEntityEffectsContract.Request):
            EffectOperation<com.apeyron.theatron.api.world.WorldEntityEffectsContract.Result> = error("No entity effect expected")
        override fun damage(request: com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damage):
            EffectOperation<com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damaged> = error("No entity damage expected")
    })
}

internal fun ModuleBindings.worldReads(read: (UUID?) -> java.util.Optional<WorldLocation>) {
    provide(ContractKey(com.apeyron.theatron.api.world.WorldReadContract.CAPABILITY.id(), com.apeyron.theatron.api.world.WorldReadContract.VERSION, com.apeyron.theatron.api.world.WorldReadContract::class.java),
        com.apeyron.theatron.api.world.WorldReadContract { player -> read(player) })
}
