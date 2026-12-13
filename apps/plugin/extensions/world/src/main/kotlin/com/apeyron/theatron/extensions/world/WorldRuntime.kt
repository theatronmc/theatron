package com.apeyron.theatron.extensions.world

import com.apeyron.theatron.api.world.WorldEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.runtime.*

class WorldRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.locations()
        entries.entityEffects()
        for (id in listOf("visual-lightning", "particles")) entries.action("theatron:world.$id") { context ->
            val location = WorldLocation.fromJson((context.values.getValue("theatron:world.location") as EntryValue.StructuredValue).value.asJsonObject)
            val request = if (id == "visual-lightning") WorldEffectsContract.Lightning(context.playerId, location)
                else WorldEffectsContract.Particles(context.playerId, location,
                    (context.values.getValue("theatron:world.particle") as EntryValue.StringValue).value.removePrefix("minecraft:"),
                    Math.toIntExact((context.values.getValue("theatron:world.count") as EntryValue.IntegerValue).value))
            val operation = context.contracts.require(ContractKey(WorldEffectsContract.CAPABILITY.id(), WorldEffectsContract.VERSION, WorldEffectsContract::class.java)).submit(request)
            if (context.awaitCompletion(operation.completion) == WorldEffectsContract.Result.APPLIED) ExecutionOutcome.Completed("out")
            else ExecutionOutcome.Failed("world.effect-rejected", "The world effect could not be applied")
        }
    }
}
