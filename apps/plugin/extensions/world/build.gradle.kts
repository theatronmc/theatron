plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "World"
        description = "Locations, particles and distance checks in the world."
        blueprint = "com.apeyron.theatron.extensions.world.WorldBlueprint"
        artifactName = "theatron-world"
    }
}
