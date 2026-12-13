package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.api.npc.NpcEffectsContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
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

class FirstPartyNpcTest {
    @Test fun `verified NPC entries submit typed commands and wait for provider acknowledgement`() {
        val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.npcJar")),
            JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.npcRelease")))).asJsonObject),
            HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
        val player = UUID.randomUUID(); val npc = RuntimeResourceReference("theatron:npc", "actor:ada")
        val location = WorldLocation(UUID.randomUUID(), 1.5, 65.0, -3.5, 90f, 0f)
        data class Case(val id: String, val operation: String?, val values: Map<String, EntryValue>, val expected: NpcEffectsContract.Request)
        val cases = mutableListOf<Case>()
        for (op in NpcEffectsContract.PresenceOperation.entries) cases += Case("presence", op.name.lowercase(), emptyMap(), NpcEffectsContract.Presence(player, npc, op))
        cases += Case("rename", null, mapOf("name" to EntryValue.StringValue("Ada")), NpcEffectsContract.Rename(player, npc, "Ada"))
        for (op in NpcEffectsContract.MovementOperation.entries) cases += Case("movement", op.name.lowercase().replace('_', '-'), mapOf("distance" to EntryValue.DecimalValue("1.5")), NpcEffectsContract.Movement(player, npc, op, 1.5))
        cases += Case("teleport", null, mapOf("destination" to EntryValue.StructuredValue(WorldLocation.TYPE_ID, location.toJson())), NpcEffectsContract.Teleport(player, npc, location))
        cases += Case("teleport-point", null, emptyMap(), NpcEffectsContract.TeleportPoint(player, npc, RuntimeResourceReference("theatron:world-point", "point:home")))
        for (op in NpcEffectsContract.AnimationOperation.entries) cases += Case("animation", op.name.lowercase().replace('_', '-'), emptyMap(), NpcEffectsContract.Animation(player, npc, op))
        for (attack in listOf(true, false)) cases += Case("combat", if (attack) "attack-player" else "stop", mapOf("distance" to EntryValue.DecimalValue("16")), NpcEffectsContract.Combat(player, npc, attack, 16.0))
        for (case in cases) for (accepted in listOf(true, false)) {
            val scheduler = TestScheduler(); val bindings = ModuleBindings(scheduler)
            val submitted = mutableListOf<NpcEffectsContract.Request>(); val completion = CompletableFuture<NpcEffectsContract.Result>()
            bindings.provide(ContractKey(NpcEffectsContract.CAPABILITY.id(), NpcEffectsContract.VERSION, NpcEffectsContract::class.java),
                NpcEffectsContract { request -> submitted.add(request); EffectOperation(UUID.randomUUID(), completion) })
            GenerationHost(1, ExtensionLoader.load(listOf(artifact), bindings.available()), scheduler, bindings, {}).use { host ->
                val config = JsonParser.parseString("""{"npc":{"kind":"theatron:npc","key":"actor:ada"}}""").asJsonObject
                if (case.id == "teleport-point") config.add("point", JsonParser.parseString("""{"kind":"theatron:world-point","key":"point:home"}"""))
                case.operation?.let { config.addProperty("operation", it) }
                val outcomes = mutableListOf<ExecutionOutcome>()
                host.execute("theatron:npc.${case.id}", "effect", player, config, case.values.mapKeys { "theatron:npc.${it.key}" } + ("theatron:npc.target" to EntryValue.ReferenceValue(npc.kind(), npc.key())), outcomes::add)
                assertEquals(listOf(case.expected), submitted); assertTrue(outcomes.isEmpty())
                completion.complete(if (accepted) NpcEffectsContract.Result.APPLIED else NpcEffectsContract.Result.REJECTED); scheduler.advance(2)
                if (accepted) assertEquals("out", (outcomes.single() as ExecutionOutcome.Completed).output)
                else assertTrue(outcomes.single() is ExecutionOutcome.Failed)
            }
        }
    }
}
