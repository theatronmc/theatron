package com.apeyron.theatron.extensions.regions

import com.apeyron.theatron.api.region.RegionReadContract
import com.apeyron.theatron.api.region.RegionEventsContract
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** Spatial configuration stays semantic; Regions owns geometry and provider access. */
class RegionsBlueprint : ExtensionBlueprint {
    override val runtimeClass = RegionsRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:regions", "2.0.1", target) {
        module(RegionReadContract.CAPABILITY.id(), RegionReadContract.VERSION)
        module(RegionEventsContract.CAPABILITY.id(), RegionEventsContract.VERSION)
        for ((id, label) in listOf("enter" to "Player enters a Region", "exit" to "Player leaves a Region")) {
            entry("theatron:regions.$id", "event", label, RegionEventsContract.CAPABILITY.id()) {
                description("Runs when a player changes membership in the selected Region during gameplay.")
                reference("region", "Region", RegionReadContract.REGION_KIND)
                produces("theatron:regions.position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
                port("position", "output", "value", "structured", context = "theatron:regions.position", target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Player block position")
                port("out", "output", label = "When it happens")
            }
        }
        entry("theatron:regions.contains", "condition", "Position is inside a Region", RegionReadContract.CAPABILITY.id()) {
            description("Checks a block position against the selected published Region.")
            reference("region", "Region", RegionReadContract.REGION_KIND)
            consumes("theatron:regions.position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
            port("position", "input", "value", "structured", context = "theatron:regions.position", target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Block position")
            port("result", "output", "condition", "boolean", label = "Inside Region")
        }
    }
}
