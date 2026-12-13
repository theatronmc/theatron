package com.apeyron.theatron.extensions.farming

import com.apeyron.theatron.api.content.ItemObservation
import com.apeyron.theatron.api.world.WorldBlockOperationsContract
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.extension

/** First-party mining and farming abilities: bounded configuration over World's block operations, never Paper. */
class FarmingBlueprint : ExtensionBlueprint {
    override val runtimeClass = FarmingRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:farming", "1.3.1", target) {
        module(WorldBlockOperationsContract.CAPABILITY.id(), WorldBlockOperationsContract.VERSION)
        entry(FarmingRuntime.AREA_MINING, "action", "Area mining", WorldBlockOperationsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Breaks the blocks around the observed broken block as the player, a few per tick. Each block asks " +
                "protection like a normal break and costs the tool's normal durability; changed, protected or unharvestable " +
                "blocks are skipped. Continues through Stopped early when the tool breaks or leaves the hand first.")
            boundedInteger("radius", "Radius", 1, WorldBlockOperationsContract.MAX_RADIUS.toLong())
            // Radius 4 by 3 layers is 242 blocks: every accepted pair stays within the 256-block job bound.
            boundedInteger("depth", "Depth in layers", 1, 3, required = false)
            enumChoice("mineable", "Blocks", mapOf("any" to "Any block the tool harvests", "pickaxe" to "Pickaxe blocks",
                "axe" to "Axe blocks", "shovel" to "Shovel blocks", "hoe" to "Hoe blocks"), default = "any", required = false)
            consumes("theatron:farming.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
            port("details", "input", "value", "structured", context = "theatron:farming.details",
                target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed broken block")
            port("in", "input", label = "Mine the area")
            port("out", "output", label = "Mined")
            port("partial", "output", label = "Stopped early")
            for ((key, label) in listOf("changed" to "Blocks broken", "skipped" to "Blocks skipped")) {
                produces("theatron:farming.$key", "integer")
                port(key, "output", "value", "integer", context = "theatron:farming.$key", label = label)
            }
        }
        entry(FarmingRuntime.HARVEST, "action", "Harvest and replant", WorldBlockOperationsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Harvests the mature crops of the chosen kinds around the clicked block as the player, a few per tick: " +
                "each crop asks protection like a normal break and drops as usual. Replanting takes one plain seed from the " +
                "inventory per crop, only on the crop's soil and only where placing is allowed; a crop that cannot be " +
                "replanted stays harvested and continues through Not all replanted.")
            boundedInteger("radius", "Radius", 0, WorldBlockOperationsContract.MAX_RADIUS.toLong())
            boundedInteger("height", "Layers above and below", 0, WorldBlockOperationsContract.MAX_HARVEST_HEIGHT.toLong())
            for ((key, _, label) in FarmingRuntime.CROPS) boolean(key, label, default = true, required = false)
            enumChoice("replant", "Replanting", mapOf("inventory" to "Replant with seeds from the inventory", "none" to "Do not replant"),
                default = "inventory", required = false)
            consumes("theatron:farming.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
            port("details", "input", "value", "structured", context = "theatron:farming.details",
                target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed clicked block")
            port("in", "input", label = "Harvest")
            port("out", "output", label = "Harvested")
            port("partial", "output", label = "Not all replanted")
            for ((key, label) in listOf("harvested" to "Crops harvested", "replanted" to "Crops replanted", "skipped" to "Crops skipped")) {
                produces("theatron:farming.$key", "integer")
                port(key, "output", "value", "integer", context = "theatron:farming.$key", label = label)
            }
        }
        entry(FarmingRuntime.WATER, "action", "Water farmland", WorldBlockOperationsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Moistens the dry farmland around the clicked block, and under it, to the chosen moisture, as the player, a " +
                "few blocks per tick: each block asks protection as the player's own change. Nothing is made to grow and no " +
                "chunk is loaded. Spend the can's charge before it, so an empty can is refused there; when there is no dry " +
                "farmland it changes nothing and continues through Nothing to water, where a restore can give the charge back.")
            boundedInteger("radius", "Radius", 0, WorldBlockOperationsContract.MAX_RADIUS.toLong())
            boundedInteger("moisture", "Moisture (1–7)", 1, WorldBlockOperationsContract.MAX_MOISTURE.toLong())
            consumes("theatron:farming.details", "structured", ItemObservation.TYPE_ID, ItemObservation.schema())
            port("details", "input", "value", "structured", context = "theatron:farming.details",
                target = ItemObservation.TYPE_ID, schema = ItemObservation.schema(), label = "Observed clicked block")
            port("in", "input", label = "Water")
            port("out", "output", label = "Watered")
            port("partial", "output", label = "Stopped early")
            port("nothing", "output", label = "Nothing to water")
            for ((key, label) in listOf("changed" to "Farmland moistened", "skipped" to "Farmland skipped")) {
                produces("theatron:farming.$key", "integer")
                port(key, "output", "value", "integer", context = "theatron:farming.$key", label = label)
            }
        }
        entry(FarmingRuntime.REFILL, "action", "Refill from water", WorldBlockOperationsContract.CAPABILITY.id()) {
            effect("at-most-once")
            description("Fills from the water source or water cauldron the player looks at within five blocks. A source stays; a " +
                "cauldron loses one level, as filling a bottle does, and protection may keep it. Restore the can's charges after it.")
            port("in", "input", label = "Refill")
            port("out", "output", label = "Filled")
            produces("theatron:farming.source", "string")
            port("source", "output", "value", "string", context = "theatron:farming.source", label = "Water or cauldron")
        }
    }
}
