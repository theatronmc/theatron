import java.util.zip.ZipFile

dependencies {
    val packetEventsVersion: String by rootProject.extra
    val paperApiVersion: String by rootProject.extra
    compileOnly("com.github.retrooper:packetevents-api:$packetEventsVersion")
    compileOnly("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    testImplementation(project(":module-api"))
    testImplementation("com.github.retrooper:packetevents-api:$packetEventsVersion")
    testImplementation("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    // PacketEvents marks Netty as server-provided; the isolated JVM packet-structure test supplies
    // the buffer implementation explicitly. This matches the existing plugin test baseline.
    testImplementation("io.netty:netty-buffer:4.1.115.Final")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("org.mockito:mockito-core:5.15.2")
    testRuntimeOnly("net.bytebuddy:byte-buddy:1.18.11")
    testRuntimeOnly("net.bytebuddy:byte-buddy-agent:1.18.11")
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

val targetIdentity = rootProject.extra["targetIdentity"] as String
val minecraftVersion = rootProject.extra["minecraftVersion"] as String
val targetProtocol = rootProject.extra["targetProtocol"] as Int
@Suppress("UNCHECKED_CAST")
val sourceFamily = (rootProject.extra["targetSourceFamily"] as (String) -> String)("gesture")

// Every lane compiles the same Gesture backend; its source family contributes only the player watcher
// layout (`PlayerWatcherLayout`, indices 15–20). An exact-lane seam holds only what one lane's API forces.
val exactSeam = file("src/targets/exact/$targetIdentity/java").takeIf { it.isDirectory }
    ?: file("src/targets/exact/default/java")
sourceSets {
    named("main") {
        java.srcDir("src/targets/$sourceFamily/java")
        java.srcDir(exactSeam)
    }
}

// The lane facts the backend reads at runtime instead of naming a version (see TargetIdentity).
tasks.named<ProcessResources>("processResources") {
    val identity = mapOf("target" to targetIdentity, "minecraftVersion" to minecraftVersion, "protocol" to targetProtocol.toString())
    inputs.properties(identity)
    filesMatching("theatron-target.properties") { expand(identity) }
}

tasks.test {
    useJUnitPlatform()
    systemProperty("theatron.target", targetIdentity)
    systemProperty("theatron.minecraft-version", minecraftVersion)
    systemProperty("theatron.protocol", targetProtocol)
    systemProperty("theatron.gesture.fixtureRoot", rootProject.projectDir.resolve("../../specs/fixtures/gesture/v2").absolutePath)
}

val gestureJar = tasks.named<Jar>("jar")
val verifyGestureBackendArtifact = tasks.register("verifyGestureBackendArtifact") {
    group = "verification"
    description = "Proves that an exact Gesture artifact carries the packet backend, its family's watcher layout and its own lane identity."
    dependsOn(gestureJar)
    inputs.file(gestureJar.flatMap { it.archiveFile })
    inputs.property("theatron.target", targetIdentity)
    inputs.property("theatron.sourceFamily", sourceFamily)

    doLast {
        val archive = gestureJar.get().archiveFile.get().asFile
        ZipFile(archive).use { zip ->
            val names = zip.entries().asSequence().map { it.name }.toSet()
            val pkg = "com/apeyron/theatron/module/gesture/"
            check("${pkg}TargetGesturePackets.class" in names) { "$targetIdentity Gesture artifact is missing the compiled runtime's packet backend" }
            check("${pkg}PlayerWatcherLayout.class" in names) { "$targetIdentity Gesture artifact is missing its $sourceFamily watcher layout" }
            check("${pkg}TargetEntityIds.class" in names) { "$targetIdentity Gesture artifact is missing its exact-lane entity id seam" }
            val descriptor = zip.getInputStream(zip.getEntry("theatron-module.yml")).bufferedReader().use { it.readText() }
            check("minecraft-versions: [\"$minecraftVersion\"]" in descriptor) { "$targetIdentity Gesture descriptor names another Minecraft version" }
            check("target: $targetIdentity" in descriptor) { "$targetIdentity Gesture descriptor names another target" }
            val identity = zip.getInputStream(zip.getEntry("theatron-target.properties")).bufferedReader().use { it.readText() }
            check("protocol=$targetProtocol" in identity && "minecraftVersion=$minecraftVersion" in identity) {
                "$targetIdentity Gesture artifact carries an unexpanded or foreign target identity"
            }
        }
    }
}

tasks.named("check") {
    dependsOn(verifyGestureBackendArtifact)
}
