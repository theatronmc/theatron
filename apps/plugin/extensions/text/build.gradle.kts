plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Text"
        description = "Plain text, number formatting and text composition."
        blueprint = "com.apeyron.theatron.extensions.text.TextBlueprint"
        artifactName = "theatron-text"
    }
}
