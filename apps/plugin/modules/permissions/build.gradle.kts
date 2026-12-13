/* theatron-permissions — provider-neutral permission runtime backed by LuckPerms. */

val paperApiVersion = rootProject.extra["paperApiVersion"] as String
val luckPermsApiVersion = rootProject.extra["luckPermsApiVersion"] as String

dependencies {
    compileOnly("net.luckperms:api:$luckPermsApiVersion")

    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation("net.luckperms:api:$luckPermsApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation("org.mockito:mockito-core:5.15.2")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test { useJUnitPlatform() }
