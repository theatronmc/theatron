plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Quests"
        description = "Quest objectives, progress changes, completion and rewards."
        blueprint = "com.apeyron.theatron.extensions.quest.QuestBlueprint"
        artifactName = "theatron-quest"
    }
}
