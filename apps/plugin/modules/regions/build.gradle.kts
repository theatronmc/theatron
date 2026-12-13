/* theatron-regions — Theatron Region behavior plus its WorldGuard provider adapter. */

val paperApiVersion = rootProject.extra["paperApiVersion"] as String
val worldGuardVersion = rootProject.extra["worldGuardVersion"] as String
val worldEditVersion = rootProject.extra["worldEditVersion"] as String

dependencies {
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    compileOnly("com.sk89q.worldguard:worldguard-bukkit:$worldGuardVersion") { isTransitive = false }
    compileOnly("com.sk89q.worldguard:worldguard-core:$worldGuardVersion") { isTransitive = false }
    compileOnly("com.sk89q.worldedit:worldedit-bukkit:$worldEditVersion") { isTransitive = false }
    compileOnly("com.sk89q.worldedit:worldedit-core:$worldEditVersion") { isTransitive = false }

    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation("com.sk89q.worldguard:worldguard-bukkit:$worldGuardVersion") { isTransitive = false }
    testImplementation("com.sk89q.worldguard:worldguard-core:$worldGuardVersion") { isTransitive = false }
    testImplementation("com.sk89q.worldguard.worldguard-libs:core:$worldGuardVersion") { isTransitive = false }
    testImplementation("com.sk89q.worldedit:worldedit-bukkit:$worldEditVersion") { isTransitive = false }
    testImplementation("com.sk89q.worldedit:worldedit-core:$worldEditVersion") { isTransitive = false }
    testImplementation("com.sk89q.worldedit.worldedit-libs:core:$worldEditVersion") { isTransitive = false }
    testImplementation("org.mockito:mockito-core:5.15.2")
    testRuntimeOnly("io.papermc:paperlib:1.0.8")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

sourceSets.test {
    resources.srcDir(rootProject.file("../../packages/shared-types/src/__fixtures__"))
}

tasks.test {
    val fixtures = rootProject.file("../../specs/fixtures/extensions")
    inputs.file(fixtures.resolve("region-reference-identities-v1.json"))
    systemProperty("theatron.extensionFixtures", fixtures.absolutePath)
    useJUnitPlatform()
}
