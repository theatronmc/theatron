dependencies {
    compileOnly(project(":extension-sdk"))
    // Furniture beds' presentation only (PacketEventsBedPresentation): a soft dependency, loaded only when the plugin is enabled.
    val packetEventsVersion: String by rootProject.extra
    compileOnly("com.github.retrooper:packetevents-api:$packetEventsVersion")
    compileOnly("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    testImplementation(project(":extension-sdk"))
    val paperApiVersion: String by rootProject.extra
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("org.mockito:mockito-core:5.15.2")
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation(project(":module-api"))
    testImplementation(project(":core"))
    testImplementation(project(":modules:flow"))
    testImplementation(project(":modules:world"))
    // A real Quest advancing from a furniture interaction: Quest's own Story store and projection.
    testImplementation(project(":modules:quest"))
    testRuntimeOnly("org.xerial:sqlite-jdbc:3.49.1.0")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

val targetIdentity = rootProject.extra["targetIdentity"] as String

tasks.withType<Test>().configureEach {
    systemProperty("theatron.target", targetIdentity)
    systemProperty("theatron.javaRelease", rootProject.extra["runtimeBytecodeVersion"] as Int)
    @Suppress("UNCHECKED_CAST")
    val mockBukkitGaps = rootProject.extra["targetMockBukkitGaps"] as List<String>
    systemProperty("theatron.mockBukkitGaps", mockBukkitGaps.joinToString(","))
    for (name in listOf("item", "player", "story", "logic", "gameplay", "world", "combat", "farming")) {
        val extension = project(":extensions:$name")
        dependsOn("${extension.path}:build")
        systemProperty("theatron.${name}Jar", extension.layout.buildDirectory.file("libs/theatron-$name-$targetIdentity.jar").get().asFile.absolutePath)
        systemProperty("theatron.${name}Release", extension.layout.buildDirectory.file("libs/theatron-$name-$targetIdentity.release.json").get().asFile.absolutePath)
        inputs.files(extension.layout.buildDirectory.dir("libs"))
    }
}

// The item factory and spawn world are selected by source family (ADR-0134): `paper-1.21` or `paper-26`.
@Suppress("UNCHECKED_CAST")
val contentSourceFamily = (rootProject.extra["targetSourceFamily"] as (String) -> String)("content")

sourceSets.named("main") {
    java.srcDir("src/targets/$contentSourceFamily/java")
}

tasks.test {
    useJUnitPlatform()
    // The capability labels Content's reporter shares with the Engine's pinned catalog, read from the repository's fixtures.
    val itemFixtures = rootProject.file("../../specs/fixtures/items")
    inputs.file(itemFixtures.resolve("runtime-capability-labels.json"))
    systemProperty("theatron.itemFixtures", itemFixtures.absolutePath)
}
