/*
 * theatron-ui — UI Primitives and their Renderers (ADR-0151). Owns the renderer registry, the Viewer
 * Profiles and the baseline renderers: the chat renderer for Prompt is the former conversation chat
 * surface, moved unchanged, so this is the PacketEvents consumer that dialogue used to be.
 */
dependencies {
    val packetEventsVersion: String by rootProject.extra
    val paperApiVersion: String by rootProject.extra
    compileOnly("com.github.retrooper:packetevents-api:$packetEventsVersion")
    compileOnly("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    testImplementation(project(":module-api"))
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation("com.github.retrooper:packetevents-api:$packetEventsVersion")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

sourceSets.named("main") {
    java.srcDir(rootProject.layout.projectDirectory.dir("provider-probes/packetevents/src/main/java"))
}

tasks.test { useJUnitPlatform() }
