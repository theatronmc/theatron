package com.apeyron.theatron.extensions.blocks

import com.apeyron.theatron.api.flow.BlockEventsExtensionContract
import com.apeyron.theatron.api.world.BlockPosition
import com.apeyron.theatron.extensions.sdk.ExtensionBlueprint
import com.apeyron.theatron.extensions.sdk.EntryBuilder
import com.apeyron.theatron.extensions.sdk.extension

/** Events expose typed values so ordinary condition entries can decide what follows. */
class BlocksBlueprint : ExtensionBlueprint {
    override val runtimeClass = BlocksRuntime::class.java.name
    override fun describe(target: String) = extension("theatron:blocks", "3.0.1", target) {
        module("theatron:block-events", BlockEventsExtensionContract.VERSION)
        for ((id, label) in listOf("break" to "Player breaks a block", "place" to "Player places a block")) {
            entry("theatron:blocks.$id", "event", label, "theatron:block-events") {
                blockOutputs()
            }
        }
        entry("theatron:blocks.click", "event", "Player clicks a block", "theatron:block-events") {
            description("Runs for a main-hand click when using the block is allowed.")
            enumChoice("click", "Click", linkedMapOf("right" to "Right click", "left" to "Left click"), default = "right")
            blockOutputs()
        }
        entry("theatron:blocks.coordinate", "value", "Block coordinate", "theatron:block-events") {
            enumChoice("axis", "Coordinate", linkedMapOf("x" to "X (east / west)", "y" to "Y (height)", "z" to "Z (south / north)"), default = "x")
            consumes("theatron:blocks.position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
            port("position", "input", "value", "structured", context = "theatron:blocks.position", target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Block position")
            port("value", "output", "value", "integer", label = "Coordinate")
        }

    }
}

private fun EntryBuilder.blockOutputs() {
    produces("theatron:blocks.material", "string")
    produces("theatron:blocks.position", "structured", BlockPosition.TYPE_ID, BlockPosition.schema())
    port("position", "output", "value", "structured", context = "theatron:blocks.position", target = BlockPosition.TYPE_ID, schema = BlockPosition.schema(), label = "Block position")
    port("out", "output", label = "When it happens")
    port("block", "output", "value", "string", context = "theatron:blocks.material", label = "Block material")
}
