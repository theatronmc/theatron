import org.jetbrains.kotlin.gradle.dsl.KotlinJvmProjectExtension

plugins { kotlin("jvm") apply false }

val kotlinVersion = providers.gradleProperty("theatronKotlinVersion").get()

subprojects {
    group = rootProject.property("group").toString()
    version = rootProject.property("version").toString()
    repositories { mavenCentral() }
    plugins.withId("org.jetbrains.kotlin.jvm") {
        extensions.configure<KotlinJvmProjectExtension> { jvmToolchain(21) }
        dependencies {
            add("compileOnly", "org.jetbrains.kotlin:kotlin-stdlib:$kotlinVersion")
            add("testImplementation", "org.jetbrains.kotlin:kotlin-stdlib:$kotlinVersion")
        }
    }
}

tasks.register("check") {
    dependsOn(subprojects.map { "${it.path}:check" })
    dependsOn(gradle.includedBuild("extension-gradle-plugin").task(":check"))
}
