plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

// The Gesture module already ships as theatron-gesture.jar; the extension must not share its name.
theatron {
    namespace = "theatron"
    extension {
        name = "NPC gestures"
        description = "Plays a bundled gesture clip on an NPC."
        blueprint = "com.apeyron.theatron.extensions.gesture.GestureBlueprint"
        artifactName = "theatron-gesture-extension"
    }
}
