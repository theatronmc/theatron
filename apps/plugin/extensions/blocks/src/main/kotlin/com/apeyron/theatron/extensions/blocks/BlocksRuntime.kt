package com.apeyron.theatron.extensions.blocks

import com.apeyron.theatron.api.flow.BlockEventsExtensionContract
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.sdk.runtime.*

/** Paper cancellation, normalization and subscription ownership belong to the Flow module. */
class BlocksRuntime : RuntimeExtension {
    private val blocks = ContractKey("theatron:block-events", BlockEventsExtensionContract.VERSION, BlockEventsExtensionContract::class.java)
    override fun register(entries: EntryRegistrar) {
        for (id in listOf("break", "place", "click")) {
            entries.event("theatron:blocks.$id") { context, emit ->
                val kind = when (id) {
                    "break" -> BlockEventsExtensionContract.Kind.BREAK
                    "place" -> BlockEventsExtensionContract.Kind.PLACE
                    else -> if (context.configuration()["click"].asString == "left") BlockEventsExtensionContract.Kind.LEFT_CLICK else BlockEventsExtensionContract.Kind.RIGHT_CLICK
                }
                context.contracts.require(blocks).subscribe(kind) { occurrence ->
                    emit(EventOccurrence(occurrence.playerId(), "out", mapOf(
                        "theatron:blocks.material" to EntryValue.StringValue(occurrence.blockKey()),
                        "theatron:blocks.position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, occurrence.position().toJson())
                    )))
                }
            }
        }
        entries.value("theatron:blocks.coordinate") { context ->
            val position = context.values.getValue("theatron:blocks.position") as EntryValue.StructuredValue
            EntryValue.IntegerValue(position.value.asJsonObject[context.configuration()["axis"].asString].asLong)
        }

    }
}
