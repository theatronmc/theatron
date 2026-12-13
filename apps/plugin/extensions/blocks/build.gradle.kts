plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Blocks"
        description = "Player events for breaking, placing and clicking blocks, with the block material and position."
        blueprint = "com.apeyron.theatron.extensions.blocks.BlocksBlueprint"
        artifactName = "theatron-blocks"
    }
}
