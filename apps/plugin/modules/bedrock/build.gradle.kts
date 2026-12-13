/*
 * theatron-bedrock — the opt-in Bedrock Support module (ADR-0147). Installed only when the server's
 * Bedrock Support setting is on; the kernel only provisions the Set's jars (ADR-0053 §2).
 *
 * Geyser, Floodgate and ViaVersion are `compileOnly` and never shaded: they are the running
 * plugins' own classes, reached through the module loader's provider delegation
 * (`soft-depends-plugins`). Any of them may be absent at runtime; the module reports `degraded`.
 * PacketEvents, equally optional, draws the Bedrock Prompt renderer's per-viewer speech bubbles
 * (Sprint 197.4).
 */
val paperApiVersion = rootProject.extra["paperApiVersion"] as String
val geyserApiVersion = rootProject.extra["geyserApiVersion"] as String
val floodgateApiVersion = rootProject.extra["floodgateApiVersion"] as String
val viaVersionApiVersion = rootProject.extra["viaVersionApiVersion"] as String
val packetEventsVersion = rootProject.extra["packetEventsVersion"] as String

dependencies {
    compileOnly("org.geysermc.geyser:api:$geyserApiVersion")
    compileOnly("org.geysermc.floodgate:api:$floodgateApiVersion")
    compileOnly("com.viaversion:viaversion-api:$viaVersionApiVersion")
    compileOnly("com.github.retrooper:packetevents-api:$packetEventsVersion")
    compileOnly("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test { useJUnitPlatform() }
