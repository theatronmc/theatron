package com.apeyron.theatron.extensions.conversation

import com.apeyron.theatron.api.conversation.ConversationEffectsContract
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

class ConversationBlueprint : ExtensionBlueprint {
    override val runtimeClass = ConversationRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:conversation", "2.0.1", target) {
        module(ConversationEffectsContract.CAPABILITY.id(), ConversationEffectsContract.VERSION)
        // A Conversation action program starts here. The Conversation runtime supplies the session
        // speaker as the same NPC context an NPC Flow receives from its owner (ADR-0111).
        entry(ConversationRuntime.SPEAKER_CALLED, "event", "When the conversation runs an action", ConversationEffectsContract.CAPABILITY.id()) {
            description("Runs a Conversation action with the NPC that speaks in the session.")
            port("out", "output", label = "Run the actions")
            produces(ConversationRuntime.SPEAKER_CONTEXT, "reference", "theatron:npc")
            port("npc", "output", "value", "reference", context = ConversationRuntime.SPEAKER_CONTEXT, target = "theatron:npc", label = "Conversation speaker")
        }
        entry("theatron:conversation.open", "behavior", "Play a conversation", ConversationEffectsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Continues when the player completes the dialogue. Closing or replacing the session stops this path.")
            reference("conversation", "Conversation", ConversationEffectsContract.CONVERSATION_KIND)
            text("anchorKey", "Conversation owner", 512)
            text("speaker", "Speaker", 256, required = false)
            consumes("theatron:conversation.speaker", "string")
            port("speaker", "input", "value", "string", context = "theatron:conversation.speaker", literalField = "speaker", label = "Speaker")
            consumes("theatron:conversation.location", "structured", WorldLocation.TYPE_ID, WorldLocation.schema())
            port("location", "input", "value", "structured", context = "theatron:conversation.location", target = WorldLocation.TYPE_ID, schema = WorldLocation.schema(), label = "Conversation location")
            port("in", "input", label = "Open the dialogue"); port("out", "output", label = "Dialogue completed")
        }
    }
}
