plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Combat"
        description = "Bounded combat abilities, damage effects and projectiles."
        blueprint = "com.apeyron.theatron.extensions.combat.CombatBlueprint"
        artifactName = "theatron-combat"
    }
}
