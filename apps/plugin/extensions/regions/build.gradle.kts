plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Regions"
        description = "Events and checks for players and blocks inside regions."
        blueprint = "com.apeyron.theatron.extensions.regions.RegionsBlueprint"
        artifactName = "theatron-regions-extension"
    }
}
