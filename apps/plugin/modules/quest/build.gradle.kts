val paperApiVersion = rootProject.extra["paperApiVersion"] as String

dependencies {
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    testRuntimeOnly(project(":extension-standard"))
    testRuntimeOnly("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    compileOnly("me.clip:placeholderapi:${rootProject.extra["placeholderApiVersion"]}")
    testImplementation("me.clip:placeholderapi:${rootProject.extra["placeholderApiVersion"]}")
    testImplementation("org.mockito:mockito-core:5.15.2")
    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
    testRuntimeOnly("org.xerial:sqlite-jdbc:3.49.1.0")
}

tasks.test {
    useJUnitPlatform()
    val fixtures = rootProject.file("../../specs/fixtures/extensions")
    inputs.dir(fixtures).withPathSensitivity(PathSensitivity.RELATIVE)
    systemProperty("theatron.extensionFixtures", fixtures.absolutePath)
}
