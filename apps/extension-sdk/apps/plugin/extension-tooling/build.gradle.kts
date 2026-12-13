plugins { kotlin("jvm") }

dependencies {
    compileOnly(project(":extension-sdk"))
    compileOnly(project(":extension-standard"))
    compileOnly("com.google.code.gson:gson:2.11.0")
    testImplementation(project(":extension-sdk"))
    testImplementation(project(":extension-standard"))
    testImplementation("com.google.code.gson:gson:2.11.0")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test { useJUnitPlatform() }
