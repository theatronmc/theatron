/*
 * theatron-diagnostics — a FEATURE module (ADR-0053 §2, ADR-0129, ADR-0130): Server Log Snapshot,
 * Server File Listing and approved Server File Changes over the kernel's file surfaces. Compiles
 * against `:module-api` and paper-api, and nothing else. It names no external plugin, so it pins none.
 */
dependencies {
    val paperApiVersion = rootProject.extra["paperApiVersion"] as String
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test { useJUnitPlatform() }
