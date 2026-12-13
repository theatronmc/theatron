package com.apeyron.theatron.extensions.npc

import com.apeyron.theatron.api.npc.NpcEffectsContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.runtime.*

class NpcRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        for (id in listOf("presence", "rename", "movement", "teleport", "teleport-point", "animation", "combat")) entries.action("theatron:npc.$id") { context ->
            val config = context.configuration(); val raw = context.values.getValue("theatron:npc.target") as EntryValue.ReferenceValue
            val npc = RuntimeResourceReference(raw.kind, raw.key)
            fun operation() = config["operation"].asString.uppercase().replace('-', '_')
            fun distance() = (context.values.getValue("theatron:npc.distance") as EntryValue.DecimalValue).value.toDouble()
            val request = when (id) {
                "presence" -> NpcEffectsContract.Presence(context.playerId, npc, NpcEffectsContract.PresenceOperation.valueOf(operation()))
                "rename" -> NpcEffectsContract.Rename(context.playerId, npc, (context.values.getValue("theatron:npc.name") as EntryValue.StringValue).value)
                "movement" -> NpcEffectsContract.Movement(context.playerId, npc, NpcEffectsContract.MovementOperation.valueOf(operation()), distance())
                "teleport" -> NpcEffectsContract.Teleport(context.playerId, npc, WorldLocation.fromJson((context.values.getValue("theatron:npc.destination") as EntryValue.StructuredValue).value.asJsonObject))
                "teleport-point" -> config.getAsJsonObject("point").let { NpcEffectsContract.TeleportPoint(context.playerId, npc, RuntimeResourceReference(it["kind"].asString, it["key"].asString)) }
                "animation" -> NpcEffectsContract.Animation(context.playerId, npc, NpcEffectsContract.AnimationOperation.valueOf(operation()))
                else -> NpcEffectsContract.Combat(context.playerId, npc, config["operation"].asString == "attack-player", distance())
            }
            val submitted = context.contracts.require(ContractKey(NpcEffectsContract.CAPABILITY.id(), NpcEffectsContract.VERSION, NpcEffectsContract::class.java)).submit(request)
            if (context.awaitCompletion(submitted.completion) == NpcEffectsContract.Result.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("npc.effect-rejected", "The NPC operation could not be applied")
        }
    }
}
