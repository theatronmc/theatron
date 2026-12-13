plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "example"
    extension {
        name = "Welcome example"
        description = "Internal example package for the extension toolchain. Never released."
        blueprint = "com.apeyron.theatron.extensions.example.WelcomeBlueprint"
        artifactName = "theatron-example"
    }
}
