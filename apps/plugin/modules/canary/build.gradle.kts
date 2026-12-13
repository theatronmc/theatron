/*
 * theatron-canary — a FEATURE module (ADR-0053 §2): Theatron behaviour with no third party
 * behind it. Compiles against `:module-api` and paper-api, and nothing else. It names no
 * external plugin, so it pins none: an empty `dependencies:` block in its descriptor.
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
