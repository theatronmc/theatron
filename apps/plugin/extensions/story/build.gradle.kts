plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Story variables"
        description = "Reads and changes story variables."
        blueprint = "com.apeyron.theatron.extensions.story.StoryBlueprint"
        artifactName = "theatron-story"
    }
}
