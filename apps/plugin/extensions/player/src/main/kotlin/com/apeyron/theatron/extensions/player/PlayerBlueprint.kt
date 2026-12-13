package com.apeyron.theatron.extensions.player

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** First-party player stories use the public contract and ordinary descriptor-driven controls. */
class PlayerBlueprint : ExtensionBlueprint {
    override val runtimeClass = PlayerRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:player", "9.6.1", target) {
        module("theatron:flow", FlowExtensionContract.VERSION)
        module(com.apeyron.theatron.api.player.PlayerEffectsContract.CAPABILITY.id(), com.apeyron.theatron.api.player.PlayerEffectsContract.VERSION)
        module(com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id(), com.apeyron.theatron.api.player.PlayerReadContract.VERSION)
        entry("theatron:player.health", "value", "Player health", com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id()) {
            port("result", "output", "value", "structured", target = com.apeyron.theatron.api.value.Binary64Value.TYPE_ID,
                schema = com.apeyron.theatron.api.value.Binary64Value.schema(), label = "Current health")
        }
        // The two typed values an Item Command names a player by (ADR-0138): no text is spliced at dispatch.
        entry("theatron:player.name", "value", "Player name", com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id()) {
            port("result", "output", "value", "string", label = "Current player name")
        }
        entry("theatron:player.uuid", "value", "Player UUID", "theatron:flow") {
            port("result", "output", "value", "string", label = "Player UUID")
        }
        entry("theatron:player.has-permission", "condition", "Player has permission", com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id()) {
            text("permission", "Permission", maxLength = 128, required = false)
            consumes("theatron:player.permission", "string")
            port("permission", "input", "value", "string", context = "theatron:player.permission", literalField = "permission", label = "Permission")
            port("result", "output", "condition", "boolean", label = "Permission granted")
        }
        playerEffects()
        gameplayEffects()
        entry("theatron:player.join", "event", "Player joins", "theatron:flow") {
            produces("theatron:player.name", "string")
            port("out", "output", label = "When the player joins")
            port("name", "output", "value", "string", context = "theatron:player.name", label = "Player name")
        }
        entry("theatron:player.message", "action", "Send a message", "theatron:flow") {
            text("message", "Message", maxLength = 4096, required = false)
            consumes("theatron:player.message_text", "string")
            port("in", "input", label = "Send the message")
            port("text", "input", "value", "string", context = "theatron:player.message_text", label = "Message", literalField = "message")
            port("out", "output", label = "Message sent")
        }
    }
}
