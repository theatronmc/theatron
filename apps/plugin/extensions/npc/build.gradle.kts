plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "NPCs"
        description = "Moves NPCs and reads their name, destination and distance."
        blueprint = "com.apeyron.theatron.extensions.npc.NpcBlueprint"
        artifactName = "theatron-npc"
    }
}
