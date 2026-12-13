/*
 * theatron-flow — scoped Flow runtime contract and execution spine.
 * The first materializer validates scoped Flow resources; gameplay execution is layered on top.
 */

val paperApiVersion = rootProject.extra["paperApiVersion"] as String

dependencies {
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    testRuntimeOnly(project(":extension-standard"))
    testImplementation("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    testImplementation("org.mockito:mockito-core:5.15.2")
    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
}
