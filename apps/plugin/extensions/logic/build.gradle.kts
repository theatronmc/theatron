plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Logic"
        description = "Conditions, comparisons, branching and bounded repetition."
        blueprint = "com.apeyron.theatron.extensions.logic.LogicBlueprint"
        artifactName = "theatron-logic"
    }
}
