package com.apeyron.theatron.extensions.world

import com.apeyron.theatron.api.world.WorldEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

class WorldBlueprint : ExtensionBlueprint {
    override val runtimeClass = WorldRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:world", "3.5.1", target) {
        module(WorldEffectsContract.CAPABILITY.id(), WorldEffectsContract.VERSION)
        module(com.apeyron.theatron.api.world.WorldReadContract.CAPABILITY.id(), com.apeyron.theatron.api.world.WorldReadContract.VERSION)
        locations()
        entityEffects()
        for ((id, label) in listOf("visual-lightning" to "Show lightning", "particles" to "Show particles")) {
            entry("theatron:world.$id", "action", label, WorldEffectsContract.CAPABILITY.id()) {
                scopes("player", "server")
                effect("at-most-once")
                description("Uses the connected location captured by the event.")
                consumes("theatron:world.location", "structured", WorldLocation.TYPE_ID, WorldLocation.schema())
                port("location", "input", "value", "structured", context = "theatron:world.location", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Location")
                if (id == "particles") {
                    description("Uses the captured location. Particle enum names accept an optional minecraft: prefix; data-bearing particles are rejected without dispatch.")
                    text("particle", "Particle", 128, required = false)
                    consumes("theatron:world.particle", "string")
                    port("particle", "input", "value", "string", context = "theatron:world.particle", literalField = "particle", label = "Particle")
                    boundedInteger("count", "Count", 1, 4096, required = false)
                    consumes("theatron:world.count", "integer")
                    port("count", "input", "value", "integer", context = "theatron:world.count", literalField = "count", label = "Count")
                }
                port("in", "input", label = label); port("out", "output", label = "Done")
            }
        }
    }
}
