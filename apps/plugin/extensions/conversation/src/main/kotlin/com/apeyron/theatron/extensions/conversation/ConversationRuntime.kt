package com.apeyron.theatron.extensions.conversation

import com.apeyron.theatron.api.conversation.ConversationEffectsContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.WorldLocation
import com.apeyron.theatron.extensions.sdk.runtime.*

class ConversationRuntime : RuntimeExtension {
    companion object {
        const val SPEAKER_CALLED = "theatron:conversation.speaker-called"
        /** The NPC Flow owner context of `theatron:gameplay.npc-called`, so NPC action inputs accept it unchanged. */
        const val SPEAKER_CONTEXT = "theatron:gameplay.npc"
    }

    override fun register(entries: EntryRegistrar) {
        // Only the Conversation module invokes this root, through the Flow invocation contract.
        entries.event(SPEAKER_CALLED) { _, _ -> AutoCloseable {} }
        entries.behavior("theatron:conversation.open") { context ->
            val config = context.configuration(); val reference = config.getAsJsonObject("conversation")
            val request = ConversationEffectsContract.Request(context.playerId,
                RuntimeResourceReference(reference["kind"].asString, reference["key"].asString),
                (context.values.getValue("theatron:conversation.speaker") as EntryValue.StringValue).value, config["anchorKey"].asString,
                WorldLocation.fromJson((context.values.getValue("theatron:conversation.location") as EntryValue.StructuredValue).value.asJsonObject))
            val operation = context.contracts.require(ContractKey(ConversationEffectsContract.CAPABILITY.id(), ConversationEffectsContract.VERSION, ConversationEffectsContract::class.java)).submit(request)
            when (context.awaitCompletion(operation.completion)) {
                ConversationEffectsContract.Result.COMPLETED -> ExecutionOutcome.Completed("out")
                else -> ExecutionOutcome.Failed("conversation.not-completed", "The conversation did not complete")
            }
        }
    }
}
