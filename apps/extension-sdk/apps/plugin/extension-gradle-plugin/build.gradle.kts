import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    `java-gradle-plugin`
    `maven-publish`
}

// One version line for the plugin, the SDK it applies and the host that loads the result.
val buildProperties = Properties().apply { file("../gradle.properties").reader().use(::load) }
group = buildProperties.getProperty("group")
version = buildProperties.getProperty("version")
val kotlinVersion: String = buildProperties.getProperty("theatronKotlinVersion")

repositories { mavenCentral() }

java {
    withSourcesJar()
    withJavadocJar()
}

tasks.withType<JavaCompile>().configureEach {
    options.encoding = "UTF-8"
    options.release = 17
}

gradlePlugin {
    website = "https://github.com/theatronmc/extension-sdk"
    vcsUrl = "https://github.com/theatronmc/extension-sdk"
    plugins {
        create("theatronExtension") {
            id = "com.apeyron.theatron.extension"
            implementationClass = "com.apeyron.theatron.gradle.extension.TheatronExtensionPlugin"
            displayName = "Theatron extension"
            description = "Compiles a Theatron extension descriptor and packages the thin jar, release envelope and catalog entry."
        }
    }
}

// The SDK release this plugin applies: its version, runtime ABI, host Kotlin and the Paper targets it publishes.
val sdkReleaseFile = layout.buildDirectory.file("generated/sdk-release/com/apeyron/theatron/gradle/extension/sdk-release.properties")
val generateSdkRelease by tasks.registering {
    val targets = file("../targets.json")
    val runtimeAbiSource = file("../extension-sdk/src/main/kotlin/com/apeyron/theatron/extensions/sdk/runtime/RuntimeExtension.kt")
    val releaseVersion = version.toString().removeSuffix("-SNAPSHOT")
    inputs.file(targets)
    inputs.file(runtimeAbiSource)
    inputs.property("version", version.toString())
    inputs.property("kotlin", kotlinVersion)
    outputs.file(sdkReleaseFile)
    doLast {
        val abi = Regex("""const val EXTENSION_RUNTIME_ABI = (\d+)""").find(runtimeAbiSource.readText())?.groupValues?.get(1)
            ?: throw GradleException("EXTENSION_RUNTIME_ABI not found in ${runtimeAbiSource.path}")
        @Suppress("UNCHECKED_CAST")
        val publishable = ((JsonSlurper().parse(targets) as Map<String, Any>)["targets"] as List<Map<String, Any>>)
            .filter { (it["publishableFor"] as List<*>).contains(releaseVersion) }
        if (publishable.isEmpty()) throw GradleException("No target in targets.json is publishable for $releaseVersion")
        val lines = mutableListOf(
            "version=$version",
            "abi=$abi",
            "kotlin=$kotlinVersion",
            "targets=${publishable.joinToString(",") { it["name"] as String }}",
        )
        publishable.forEach { target ->
            val name = target["name"]
            lines += "target.$name.jdk=${(target["jdk"] as Number).toInt()}"
            lines += "target.$name.javaRelease=${(target["javaRelease"] as Number).toInt()}"
            lines += "target.$name.paperApi=${target["paperApi"]}"
        }
        sdkReleaseFile.get().asFile.apply { parentFile.mkdirs() }.writeText(lines.joinToString("\n", postfix = "\n"))
    }
}
sourceSets.main { resources.srcDir(generateSdkRelease.map { layout.buildDirectory.dir("generated/sdk-release").get() }) }

dependencies {
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test { useJUnitPlatform() }

tasks.javadoc { (options as StandardJavadocDocletOptions).addStringOption("Xdoclint:all,-missing", "-quiet") }

apply(from = "../gradle/sdk-publication.gradle.kts")

publishing {
    publications.withType<MavenPublication>().configureEach {
        if (name == "pluginMaven") pom {
            name = "Theatron extension Gradle plugin"
            description = "Builds Theatron extensions against the published extension SDK."
        }
    }
}
