dependencies {
    val packetEventsVersion: String by rootProject.extra
    val paperApiVersion: String by rootProject.extra
    compileOnly("com.github.retrooper:packetevents-api:$packetEventsVersion")
    compileOnly("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    // Module API is compileOnly in production (the kernel owns it), but HUD tests need its
    // runtime contracts on the test compile/runtime classpath.
    testImplementation(project(":module-api"))
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation("com.github.retrooper:packetevents-api:$packetEventsVersion")
    testImplementation("com.github.retrooper:packetevents-spigot:$packetEventsVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation(project(":core"))
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

sourceSets.named("main") {
    java.srcDir(rootProject.layout.projectDirectory.dir("provider-probes/packetevents/src/main/java"))
}

tasks.named<Jar>("jar") {
    // Do not repackage an incrementally compiled class left behind by the former local probe.
    exclude("com/apeyron/theatron/module/hud/PacketEventsProviderProbe*.class")
}

val targetIdentity = rootProject.extra["targetIdentity"] as String

tasks.test {
    useJUnitPlatform()
    systemProperty("theatron.target", targetIdentity)
}
