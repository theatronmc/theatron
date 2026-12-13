plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Items"
        description = "Custom item events, interactions, inventory operations and furniture state."
        blueprint = "com.apeyron.theatron.extensions.item.ItemBlueprint"
        artifactName = "theatron-item"
    }
}
