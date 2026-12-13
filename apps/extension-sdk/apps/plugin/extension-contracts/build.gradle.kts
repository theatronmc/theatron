import org.jetbrains.kotlin.gradle.dsl.abi.ExperimentalAbiValidation

plugins {
    `java-library`
    kotlin("jvm")
}

dependencies {
    compileOnly(project(":extension-sdk"))
    compileOnly("com.google.code.gson:gson:2.11.0")
}

kotlin {
    @OptIn(ExperimentalAbiValidation::class)
    abiValidation()
}
