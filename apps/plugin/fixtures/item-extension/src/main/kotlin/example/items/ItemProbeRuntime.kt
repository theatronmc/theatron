package example.items

import com.apeyron.theatron.api.content.ItemEventsContract
import com.apeyron.theatron.api.content.ItemReadContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.extensions.sdk.runtime.*

class ItemProbeRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        entries.condition("example:item.has-stack") { context ->
            context.reads.require(ContractKey(ItemReadContract.CAPABILITY.id(), ItemReadContract.VERSION, ItemReadContract::class.java))
                .read(context.playerId, ItemReadContract.Hand.MAIN).map { it.amount() > 1 }.orElse(false)
        }
        entries.event("example:item.hit") { context, emit ->
            val item = context.configuration().getAsJsonObject("item")
            context.contracts.require(ContractKey(ItemEventsContract.CAPABILITY.id(), ItemEventsContract.VERSION, ItemEventsContract::class.java))
                .subscribe(ItemEventsContract.Kind.HIT, RuntimeResourceReference(item["kind"].asString, item["key"].asString)) {
                    emit(EventOccurrence(it.playerId(), "out", mapOf("example:item.count" to EntryValue.IntegerValue(it.item().amount().toLong()))))
                }
        }
    }
}
