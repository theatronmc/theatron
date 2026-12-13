package com.apeyron.theatron.extensions.gesture

import com.apeyron.theatron.api.gesture.GestureEffectsContract
import com.apeyron.theatron.api.gesture.GestureIds
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.sdk.runtime.*

class GestureRuntime : RuntimeExtension {
    companion object {
        const val PLAY = "theatron:gesture.play"
        const val NPC_TARGET = "theatron:npc.target"
        const val TALK = GestureIds.TALK
        /** The Bundled Gesture Catalog (shared-types `gesture-catalog.ts`): id to Italian label. */
        val CLIPS = linkedMapOf(TALK to "Parla", "theatron:backflip" to "Backflip", "theatron:floss" to "Floss", "theatron:take_l" to "Take the L",
            "theatron:wave" to "Saluta", "theatron:dab" to "Dab", "theatron:yes" to "Sì", "theatron:no" to "No",
            "theatron:point" to "Indica", "theatron:shrug" to "Non so", "theatron:clap" to "Applaudi", "theatron:moonwalk" to "Moonwalk",
            "theatron:celebrate" to "Esultanza", "theatron:death" to "Accasciarsi",
            "theatron:six_seven" to "6-7")
        private val CONTRACT = ContractKey(GestureEffectsContract.CAPABILITY.id(), GestureEffectsContract.VERSION, GestureEffectsContract::class.java)
    }

    override fun register(entries: EntryRegistrar) {
        entries.action(PLAY) { context ->
            val config = context.configuration()
            val raw = context.values.getValue(NPC_TARGET) as EntryValue.ReferenceValue
            val playback = if (config["mode"].asString == "loop") GestureEffectsContract.Playback.loop(config["durationSeconds"].asInt)
                else GestureEffectsContract.Playback.once()
            val request = GestureEffectsContract.Request(context.playerId, RuntimeResourceReference(raw.kind, raw.key), config["clip"].asString,
                GestureEffectsContract.Audience.valueOf(config["audience"].asString.uppercase()), playback)
            // A Presentation Action: once the intent is valid the branch continues, whoever can see it.
            context.contracts.require(CONTRACT).play(request)
            ExecutionOutcome.Completed("out")
        }
    }
}
