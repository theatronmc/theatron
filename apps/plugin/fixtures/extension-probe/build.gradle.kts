plugins { kotlin("jvm") }

dependencies {
    compileOnly(project(":module-api"))
    compileOnly(project(":extension-sdk"))
}
val target = rootProject.extra["targetIdentity"] as String
tasks.jar { archiveFileName.set("theatron-extension-probe-$target.jar") }
tasks.processResources {
    val properties = mapOf("version" to project.version.toString(), "target" to target,
        "minecraftVersion" to rootProject.extra["minecraftVersion"].toString())
    inputs.properties(properties)
    filesMatching("theatron-module.yml") { expand(properties) }
}
