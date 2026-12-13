package com.apeyron.theatron.extensions.player

import com.apeyron.theatron.api.flow.FlowExtensionContract
import com.apeyron.theatron.extensions.sdk.runtime.*

/** The module owns Paper access; this extension owns entry meaning and typed bindings. */
class PlayerRuntime : RuntimeExtension {
    private val flow = ContractKey("theatron:flow", FlowExtensionContract.VERSION, FlowExtensionContract::class.java)
    override fun register(entries: EntryRegistrar) {
        entries.playerEffects()
        entries.gameplayEffects()
        entries.value("theatron:player.health") { context ->
            val reads = context.reads.require(ContractKey(
                com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id(),
                com.apeyron.theatron.api.player.PlayerReadContract.VERSION,
                com.apeyron.theatron.api.player.PlayerReadContract::class.java))
            EntryValue.StructuredValue(com.apeyron.theatron.api.value.Binary64Value.TYPE_ID,
                com.apeyron.theatron.api.value.Binary64Value(reads.health(context.playerId)).toJson())
        }
        entries.value("theatron:player.name") { context ->
            val reads = context.reads.require(ContractKey(
                com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id(),
                com.apeyron.theatron.api.player.PlayerReadContract.VERSION,
                com.apeyron.theatron.api.player.PlayerReadContract::class.java))
            EntryValue.StringValue(reads.name(context.playerId))
        }
        entries.value("theatron:player.uuid") { context ->
            EntryValue.StringValue((context.playerId ?: throw IllegalStateException("Player UUID requires a player")).toString())
        }
        entries.condition("theatron:player.has-permission") { context ->
            val reads = context.reads.require(ContractKey(
                com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY.id(),
                com.apeyron.theatron.api.player.PlayerReadContract.VERSION,
                com.apeyron.theatron.api.player.PlayerReadContract::class.java))
            reads.hasPermission(context.playerId, (context.values.getValue("theatron:player.permission") as EntryValue.StringValue).value)
        }
        entries.event("theatron:player.join") { context, emit ->
            context.contracts.require(flow).onJoin { player, name ->
                emit(EventOccurrence(player, "out", mapOf("theatron:player.name" to EntryValue.StringValue(name))))
            }
        }
        entries.action("theatron:player.message") { context ->
            context.contracts.require(flow).message(context.playerId, (context.values["theatron:player.message_text"] as EntryValue.StringValue).value)
            ExecutionOutcome.Completed("out")
        }
    }
}
