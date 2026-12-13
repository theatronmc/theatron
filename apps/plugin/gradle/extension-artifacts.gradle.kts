import java.util.zip.ZipFile

val javaReleaseVersion = rootProject.extra["runtimeBytecodeVersion"] as Int

val checkExtensionArtifacts by tasks.registering {
    group = "verification"
    description = "Verify thin extension artifacts and one host-owned Kotlin/API runtime."
    val extensions = subprojects.filter { it.path.startsWith(":extensions:") }
    dependsOn(":core:jar", extensions.map { "${it.path}:jar" })
    doLast {
        val kernel = project(":core").tasks.named<Jar>("jar").get().archiveFile.get().asFile
        ZipFile(kernel).use { jar ->
            check(jar.entries().asSequence().none { it.name.startsWith("com/apeyron/theatron/extensions/tooling/") }) {
                "Build-only extension compiler must not ship in the host"
            }
            listOf("kotlin/KotlinVersion.class",
                "kotlinx/coroutines/Job.class",
                "com/apeyron/theatron/extensions/host/lifecycle/GenerationHost.class",
                "com/apeyron/theatron/extensions/sdk/ExtensionBlueprint.class",
                "com/apeyron/theatron/extensions/standard/ExtensionStandard.class").forEach { name ->
                check(jar.getEntry(name) != null) { "Host is missing shared runtime class $name" }
            }
        }
        extensions.forEach { extension ->
            ZipFile(extension.tasks.named<Jar>("jar").get().archiveFile.get().asFile).use { jar ->
                val names = jar.entries().asSequence().map { it.name }.toList()
                check(names.none { name -> listOf("kotlin/", "kotlinx/", "com/apeyron/theatron/api/",
                    "com/apeyron/theatron/extensions/sdk/", "com/apeyron/theatron/extensions/standard/",
                    "com/apeyron/theatron/extensions/host/", "com/apeyron/theatron/extensions/tooling/").any(name::startsWith) }) {
                    "${extension.path} packages shared runtime/API classes"
                }
                check(names.none { it == "paper-plugin.yml" || it == "plugin.yml" || it == "theatron-module.yml" }) {
                    "${extension.path} must be an extension, not a module or Paper plugin"
                }
                check(jar.getEntry("extension.json") != null && jar.getEntry("theatron-extension-runtime.json") != null) {
                    "${extension.path} is missing generated descriptors"
                }
                names.filter { it.endsWith(".class") }.forEach { name ->
                    val header = jar.getInputStream(jar.getEntry(name)).use { it.readNBytes(8) }
                    val major = ((header[6].toInt() and 0xff) shl 8) or (header[7].toInt() and 0xff)
                    check(major == javaReleaseVersion + 44) { "$name targets wrong JVM bytecode $major" }
                }
            }
        }
    }
}
tasks.named("check") { dependsOn(checkExtensionArtifacts) }
