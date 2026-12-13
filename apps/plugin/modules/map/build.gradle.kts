val dynmapApiVersion = rootProject.extra["dynmapApiVersion"] as String
val paperApiVersion = rootProject.extra["paperApiVersion"] as String

dependencies {
    compileOnly("us.dynmap:DynmapCoreAPI:$dynmapApiVersion")
    testImplementation("us.dynmap:DynmapCoreAPI:$dynmapApiVersion")
    testImplementation(project(":module-api"))
    testImplementation("io.papermc.paper:paper-api:$paperApiVersion")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
}
