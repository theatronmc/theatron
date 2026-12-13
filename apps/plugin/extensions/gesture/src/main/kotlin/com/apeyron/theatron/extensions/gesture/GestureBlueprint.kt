package com.apeyron.theatron.extensions.gesture

import com.apeyron.theatron.api.gesture.GestureEffectsContract
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/**
 * "Gesto NPC" (ADR-0111): a Presentation Action, so the entry keeps the default ephemeral effect
 * and always continues. Requiring the Gesture contract puts the Gesture module in the server plan.
 */
class GestureBlueprint : ExtensionBlueprint {
    override val runtimeClass = GestureRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:gesture", "2.0.1", target) {
        module(GestureEffectsContract.CAPABILITY.id(), GestureEffectsContract.VERSION)
        entry(GestureRuntime.PLAY, "action", "Gesto NPC", GestureEffectsContract.CAPABILITY.id()) {
            description("Plays a Gesture on the NPC and continues at once. A Gesture nobody can see never stops the Flow.")
            reference("npc", "NPC", GestureEffectsContract.NPC_KIND, required = false)
            consumes(GestureRuntime.NPC_TARGET, "reference", GestureEffectsContract.NPC_KIND)
            port("npc", "input", "value", "reference", context = GestureRuntime.NPC_TARGET, target = GestureEffectsContract.NPC_KIND, literalField = "npc", label = "NPC")
            enumChoice("clip", "Gesto", GestureRuntime.CLIPS, GestureRuntime.TALK)
            enumChoice("audience", "Chi lo vede", linkedMapOf("private" to "Solo il giocatore", "nearby" to "Giocatori vicini"))
            enumChoice("mode", "Riproduzione", linkedMapOf("once" to "Una volta", "loop" to "In loop"))
            boundedInteger("durationSeconds", "Durata del loop (secondi)", 1, GestureEffectsContract.MAX_LOOP_SECONDS.toLong(), required = false)
            port("in", "input", label = "Gesto NPC"); port("out", "output", label = "Continua")
        }
    }
}
