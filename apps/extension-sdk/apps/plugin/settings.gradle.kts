pluginManagement {
    includeBuild("extension-gradle-plugin")
    plugins {
        id("org.jetbrains.kotlin.jvm") version providers.gradleProperty("theatronKotlinVersion").get()
    }
}

rootProject.name = "theatron-extension-sdk"
include(":extension-standard", ":extension-sdk", ":extension-tooling", ":extension-contracts")
