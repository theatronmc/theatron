plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Gameplay workflows"
        description = "Captures gameplay events and runs workflows, waits and NPC steps from them."
        blueprint = "com.apeyron.theatron.extensions.gameplay.GameplayBlueprint"
        artifactName = "theatron-gameplay"
    }
}
