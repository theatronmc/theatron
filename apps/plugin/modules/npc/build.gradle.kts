dependencies {
    compileOnly(project(":extension-sdk"))
    testImplementation(project(":extension-sdk"))
    testRuntimeOnly("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    val citizensVersion: String by rootProject.extra
    val paperApiVersion: String by rootProject.extra
    compileOnly("net.citizensnpcs:citizens-main:$citizensVersion") {
        exclude(group = "*", module = "*")
    }
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(rootProject.extra["mockBukkitCoordinate"] as String)
    testImplementation("net.citizensnpcs:citizens-main:$citizensVersion") {
        exclude(group = "*", module = "*")
    }
    testImplementation("org.mockito:mockito-core:5.15.2")
    testRuntimeOnly("net.citizensnpcs:citizens-main:$citizensVersion") {
        exclude(group = "*", module = "*")
    }
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

val targetIdentity = rootProject.extra["targetIdentity"] as String

tasks.test {
    useJUnitPlatform()
    systemProperty("theatron.target", targetIdentity)
}

tasks.processResources {
    from(rootProject.file("../../packages/shared-types/src/npc-entity-types-1.21.4.json"))
}
