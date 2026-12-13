/*
 * theatron-module-api — the SPI (ADR-0053 §3).
 *
 * What belongs here: the module lifecycle, the `ModuleContext` through which a module touches
 * the server (and which doubles as the revocation ledger), the capability registry, and the
 * capability PORTS Theatron itself names — `NpcProvider`, `MapProvider`, `EconomyProvider`.
 *
 * What does not: anything that names a third-party plugin, and anything only the kernel needs.
 * The ports live here rather than in the provider modules because the region, world and
 * presence modules all consume `NpcProvider`, and making them depend on `:modules:npc` to
 * compile against an interface whose entire purpose is that nobody names Citizens would be a
 * joke at ADR-0017's expense.
 *
 * This project ships INSIDE the kernel jar (see `:core`'s `bundled` configuration), never as a
 * separate file in `plugins/`.
 */

plugins { `java-library` }

dependencies {
    api(project(":extension-contracts"))
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    testRuntimeOnly("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    testRuntimeOnly(project(":extension-standard"))
    // paper-api comes from the root `subprojects` block: the ports speak Bukkit types
    // (`Location`, `World`) because they describe things in a Minecraft world.
    val paperApiVersion: String by rootProject.extra
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    // Bukkit registries (Attribute.SCALE in PlayerRenderCapture) need a registry provider.
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    val storyValues = rootProject.file("../../specs/fixtures/extensions/story-value-domain-v1.json")
    inputs.file(storyValues).withPathSensitivity(PathSensitivity.RELATIVE)
    systemProperty("theatron.storyValueVectors", storyValues.absolutePath)
    useJUnitPlatform()
}
