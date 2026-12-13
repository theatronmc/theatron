package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.ability.AbilityOutcome
import com.apeyron.theatron.api.value.Binary64Value
import com.apeyron.theatron.api.world.WorldEffectsContract
import com.apeyron.theatron.api.world.WorldEntityEffectsContract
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

class FirstPartyEntityEffectsTest {
    /** Every damage outcome World can report; only the applied one continues. */
    private val damaged = listOf(WorldEntityEffectsContract.Damaged.applied(2.5)) +
        listOf(AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.CANCELLED, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED)
            .map { WorldEntityEffectsContract.Damaged.refused(it, "refused: ${it.code()}") }

    @Test fun `verified entity effects keep exact inputs and respect refusals and all retirement paths`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.worldJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.worldRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        for (effect in listOf("damage", "potion", "knockback"))
        for (retire in listOf("none", "player", "provider", "generation", "handle"))
        for (index in (if (effect == "damage") damaged.indices else WorldEntityEffectsContract.Result.entries.indices)) {
        val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
        bindings.worldReads { java.util.Optional.empty() }
        bindings.provide(ContractKey(WorldEffectsContract.CAPABILITY.id(), WorldEffectsContract.VERSION, WorldEffectsContract::class.java),
            WorldEffectsContract { error("Damage must not submit a spatial effect") })
        val submitted = mutableListOf<Any>()
        val results = CompletableFuture<WorldEntityEffectsContract.Result>()
        val damages = CompletableFuture<WorldEntityEffectsContract.Damaged>()
        val contract = object : WorldEntityEffectsContract {
            override fun submit(request: WorldEntityEffectsContract.Request): EffectOperation<WorldEntityEffectsContract.Result> {
                submitted.add(request); return EffectOperation(UUID.randomUUID(), results)
            }
            override fun damage(request: WorldEntityEffectsContract.Damage): EffectOperation<WorldEntityEffectsContract.Damaged> {
                submitted.add(request); return EffectOperation(UUID.randomUUID(), damages)
            }
        }
        assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(artifact), bindings.available()) }
        // 2.x only reported that the Paper call returned; the package cannot load against it.
        bindings.provide(ContractKey(WorldEntityEffectsContract.CAPABILITY.id(), "2.0.0", WorldEntityEffectsContract::class.java), contract)
        assertThrows(AdmissionException::class.java) { ExtensionLoader.load(listOf(artifact), bindings.available()) }
        bindings.revoke(WorldEntityEffectsContract.CAPABILITY.id())
        bindings.provide(ContractKey(WorldEntityEffectsContract.CAPABILITY.id(), WorldEntityEffectsContract.VERSION, WorldEntityEffectsContract::class.java), contract)
        GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
            val actor = UUID.randomUUID(); val target = UUID.randomUUID(); val amount = Math.nextUp(0.01)
            if (effect == "damage" && retire == "none" && index == 0) {
                val invalid = listOf("missing" to "1.0", "1-1-1-1-1" to "1.0",
                    "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA" to "1.0", target.toString() to "0.0",
                    target.toString() to "2048.0000000000005", target.toString() to "NaN", target.toString() to "1.00")
                for ((entity, number) in invalid) {
                    val failed = mutableListOf<ExecutionOutcome>()
                    val encoded = JsonObject().apply { addProperty("value", number) }
                    host.execute("theatron:world.damage-entity", "invalid", actor, JsonObject(), mapOf(
                        "theatron:world.entity" to EntryValue.StringValue(entity),
                        "theatron:world.amount" to EntryValue.StructuredValue(Binary64Value.TYPE_ID, encoded)), failed::add)
                    scheduler.advance(2)
                    assertTrue(failed.single() is ExecutionOutcome.Failed, "$entity / $number")
                    assertTrue(submitted.isEmpty())
                }
            }
            val outcomes = mutableListOf<ExecutionOutcome>()
            val inputs = mutableMapOf<String, EntryValue>("theatron:world.entity" to EntryValue.StringValue(target.toString()))
            val expected: Any = when (effect) {
                "potion" -> {
                    inputs["theatron:world.effect"] = EntryValue.StringValue("minecraft:speed")
                    inputs["theatron:world.duration_ticks"] = EntryValue.IntegerValue(1_728_000)
                    inputs["theatron:world.amplifier"] = EntryValue.IntegerValue(255)
                    WorldEntityEffectsContract.Potion(actor, target, "minecraft:speed", 1_728_000, 255)
                }
                "knockback" -> {
                    inputs["theatron:world.strength"] = EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(amount).toJson())
                    WorldEntityEffectsContract.Knockback(actor, target, amount)
                }
                else -> {
                    inputs["theatron:world.amount"] = EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(amount).toJson())
                    WorldEntityEffectsContract.Damage(actor, target, amount, "theatron:world.damage-entity")
                }
            }
            val handle = host.execute("theatron:world.$effect-entity", effect, actor, JsonObject(), inputs, outcomes::add)
            assertEquals(listOf(expected), submitted)
            assertTrue(outcomes.isEmpty())
            when (retire) {
                "player" -> host.retirePlayer(actor)
                "provider" -> bindings.revoke(WorldEntityEffectsContract.CAPABILITY.id())
                "generation" -> host.close()
                "handle" -> handle.close()
            }
            if (effect == "damage") damages.complete(damaged[index]) else results.complete(WorldEntityEffectsContract.Result.entries[index])
            scheduler.advance(2)
            if (retire != "none") assertTrue(outcomes.isEmpty())
            else if (effect == "damage") {
                val reported = damaged[index]
                if (reported.outcome() == AbilityOutcome.APPLIED) assertEquals(listOf(ExecutionOutcome.Completed("out", mapOf(
                    "theatron:world.dealt" to EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(2.5).toJson())))), outcomes)
                else {
                    // The refusal names its outcome and carries World's reason as the diagnostic.
                    val failed = outcomes.single() as ExecutionOutcome.Failed
                    assertEquals("world.damage-entity-${reported.outcome().code()}", failed.code)
                    assertEquals(reported.detail(), failed.message)
                }
            }
            else if (WorldEntityEffectsContract.Result.entries[index] == WorldEntityEffectsContract.Result.DISPATCHED)
                assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
            else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            assertEquals(1, submitted.size)
            assertEquals(0, host.instanceCount); assertEquals(0, host.ownedResources)
        }
        }
    }
}
