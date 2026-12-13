package com.apeyron.theatron.extensions.gameplay

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.api.flow.GameplayEventSink
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

class GameplayBlueprint : ExtensionBlueprint {
    override val runtimeClass = GameplayRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:gameplay", "2.1.2", target) {
        module("theatron:flow", FlowExtensionContract.VERSION)
        module(GameplayEventSink.CAPABILITY.id(), GameplayEventSink.VERSION)
        globalEvents()
        forwardedEvents()
        for (npc in listOf(false, true)) entry(if (npc) "theatron:gameplay.npc-called" else "theatron:gameplay.called", "event", "When a gameplay workflow runs", "theatron:flow") {
            port("out", "output", label = "Run the workflow")
            for (name in listOf("playerName", "playerUuid", "worldName", "ownerLabel", "ownerKey", "x", "y", "z")) {
                val type = if (name in listOf("x", "y", "z")) "integer" else "string"
                produces("theatron:gameplay.${name.lowercase()}", type)
                port(name, "output", "value", type, context = "theatron:gameplay.${name.lowercase()}", label = name)
            }
            if (npc) {
                produces("theatron:gameplay.npc", "reference", "theatron:npc")
                port("npc", "output", "value", "reference", context = "theatron:gameplay.npc", target = "theatron:npc", label = "Workflow NPC")
            }
            produces("theatron:gameplay.origin", "structured", WorldLocation.TYPE_ID, WorldLocation.schema())
            port("origin", "output", "value", "structured", context = "theatron:gameplay.origin", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Event location")
        }
        entry("theatron:gameplay.wait", "behavior", "Wait before continuing", "theatron:flow") {
            scopes("player", "server")
            effect("none"); boundedInteger("seconds", "Seconds", 0, 300)
            port("in", "input", label = "Wait"); port("out", "output", label = "Continue")
        }
    }
}
