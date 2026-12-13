plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Farming"
        description = "Protected mining, harvesting, watering and resource conversion."
        blueprint = "com.apeyron.theatron.extensions.farming.FarmingBlueprint"
        artifactName = "theatron-farming"
    }
}
