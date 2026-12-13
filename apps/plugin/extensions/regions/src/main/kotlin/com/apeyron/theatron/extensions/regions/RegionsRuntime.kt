package com.apeyron.theatron.extensions.regions

import com.apeyron.theatron.api.region.RegionReadContract
import com.apeyron.theatron.api.region.RegionEventsContract
import com.apeyron.theatron.api.runtime.RuntimeResourceReference
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.sdk.runtime.*

/** Borrow one read per evaluation; never cache geometry, world handles or query results. */
class RegionsRuntime : RuntimeExtension {
    override fun register(entries: EntryRegistrar) {
        for ((id, kind) in listOf("enter" to RegionEventsContract.Kind.ENTER, "exit" to RegionEventsContract.Kind.EXIT)) {
            entries.event("theatron:regions.$id") { context, emit ->
                val reference = context.configuration().getAsJsonObject("region")
                context.contracts.require(EVENTS).subscribe(kind,
                    RuntimeResourceReference(reference["kind"].asString, reference["key"].asString)) { occurrence ->
                    emit(EventOccurrence(occurrence.playerId(), "out", mapOf(
                        "theatron:regions.position" to EntryValue.StructuredValue(BlockPosition.TYPE_ID, occurrence.position().toJson())
                    )))
                }
            }
        }
        entries.condition("theatron:regions.contains") { context ->
            val reference = context.configuration().getAsJsonObject("region")
            val value = context.values.getValue("theatron:regions.position") as EntryValue.StructuredValue
            val position = BlockPosition.fromJson(value.value.asJsonObject)
            context.reads.require(REGIONS).contains(
                RuntimeResourceReference(reference["kind"].asString, reference["key"].asString), position)
        }
    }
    private companion object {
        val EVENTS = ContractKey(RegionEventsContract.CAPABILITY.id(), RegionEventsContract.VERSION, RegionEventsContract::class.java)
        val REGIONS = ContractKey(RegionReadContract.CAPABILITY.id(), RegionReadContract.VERSION, RegionReadContract::class.java)
    }
}
