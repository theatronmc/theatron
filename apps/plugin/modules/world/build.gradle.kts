/*
 * theatron-world — a FEATURE module (ADR-0053 §2): Theatron behaviour with no third party
 * behind it. Compiles against `:module-api` and paper-api, and nothing else. It names no
 * external plugin, so it pins none: an empty `dependencies:` block in its descriptor.
 */

val paperApiVersion = rootProject.extra["paperApiVersion"] as String

dependencies {
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    testImplementation("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    testImplementation(project(":module-api"))
    testImplementation("org.mockito:mockito-core:5.15.2")
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
    systemProperty("theatron.extensionFixtures", rootProject.file("../../specs/fixtures/extensions").absolutePath)
}
