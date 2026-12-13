plugins { kotlin("jvm") }

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm:${providers.gradleProperty("theatronCoroutinesVersion").get()}")
    compileOnly(project(":extension-standard"))
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    testImplementation(project(":module-api"))
    compileOnly("com.google.code.gson:gson:2.11.0")
    testImplementation(project(":extension-standard"))
    testImplementation("com.google.code.gson:gson:2.11.0")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    val fixtures = rootProject.file("../../specs/fixtures/extensions")
    inputs.dir(fixtures).withPathSensitivity(PathSensitivity.RELATIVE)
    systemProperty("theatron.extensionFixtures", fixtures.absolutePath)
}

val target = rootProject.extra["targetIdentity"] as String
val packages = mapOf("example" to "theatron-example", "logic" to "theatron-logic", "player" to "theatron-player", "text" to "theatron-text", "story" to "theatron-story", "quest" to "theatron-quest", "item" to "theatron-item", "blocks" to "theatron-blocks", "world" to "theatron-world", "npc" to "theatron-npc", "conversation" to "theatron-conversation", "gameplay" to "theatron-gameplay", "regions" to "theatron-regions-extension", "combat" to "theatron-combat", "farming" to "theatron-farming", "gesture" to "theatron-gesture-extension")

tasks.test {
    for ((name, artifact) in packages) {
        val extension = project(":extensions:$name")
        dependsOn("${extension.path}:build")
        systemProperty("theatron.${name}Jar", extension.layout.buildDirectory.file("libs/$artifact-$target.jar").get().asFile.absolutePath)
        systemProperty("theatron.${name}Release", extension.layout.buildDirectory.file("libs/$artifact-$target.release.json").get().asFile.absolutePath)
        inputs.files(extension.layout.buildDirectory.dir("libs"))
    }
    val itemProbe = project(":fixtures:item-extension")
    dependsOn("${itemProbe.path}:build")
    systemProperty("theatron.itemProbeJar", itemProbe.layout.buildDirectory.file("libs/item-extension-probe-$target.jar").get().asFile.absolutePath)
    systemProperty("theatron.itemProbeRelease", itemProbe.layout.buildDirectory.file("libs/item-extension-probe-$target.release.json").get().asFile.absolutePath)
    inputs.files(itemProbe.layout.buildDirectory.dir("libs"))
    systemProperty("theatron.target", target)
    systemProperty("theatron.javaRelease", rootProject.extra["runtimeBytecodeVersion"] as Int)
}
