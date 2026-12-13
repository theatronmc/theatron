import java.security.KeyFactory
import java.security.interfaces.ECPublicKey
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import org.gradle.jvm.toolchain.JavaToolchainService

/*
 * theatron-core — the kernel, and the only Paper plugin in this build (ADR-0053 §1).
 *
 * It owns the outbound link, `config.yml`, the `/theatron` root command, the module and
 * capability registries, the frame router, the scheduler seam, the branding vocabulary, the
 * self-updater, the provisioner and the protected runtime store. It imports NO third-party plugin API.
 * Provider ownership stays in feature modules; `paper-plugin.yml` carries only optional lifecycle
 * ordering that Paper must know before the dynamic module graph exists.
 */

plugins {
    kotlin("jvm")
    // `./gradlew runServer` — downloads a Paper server and hot-loads this plugin.
    id("xyz.jpenilla.run-paper") version "3.0.2"
}

val minecraftVersion: String by rootProject.extra
val runtimeMinecraftVersion: String by rootProject.extra
val runtimeJavaVersion: Int by rootProject.extra
val paperApiCoordinate: String by rootProject.extra
val targetIdentity: String by rootProject.extra
val mockBukkitCoordinate: String by rootProject.extra
val toolchainService = extensions.getByType<JavaToolchainService>()

val deploymentRootPublicKeyPath = providers
    .gradleProperty("deploymentProductRootPublicKeyFile")
    .orElse(providers.environmentVariable("DEPLOYMENT_PRODUCT_ROOT_PUBLIC_KEY_FILE"))
val deploymentTrustRequired = providers
    .gradleProperty("deploymentTrustRequired")
    .map(String::toBoolean)
    .orElse(false)
val localDeploymentRootPublicKey = rootProject.projectDir
    .resolve("../../deployment-keys/product-root.pub")
    .canonicalFile

/**
 * Kernel-bundled libraries shipped inside the Paper plugin jar.
 *
 * The SPI is load-bearing: module classloaders delegate `com.apeyron.theatron.api.*` to the
 * kernel's loader, so there is exactly one `NpcProvider` type on the server. SQLite JDBC is the
 * other deliberate packaged dependency (sprint 41): the runtime store must work on an ordinary
 * Paper install with no external database service. Do not add another bundled library casually.
 */
val bundled: Configuration by configurations.creating {
    isTransitive = false
}

/** Every module jar, for `bundleModules` — what `runServer` boots with. */
val allModules: Configuration by configurations.creating {
    isTransitive = false
}

dependencies {
    bundled(project(":module-api"))
    bundled(project(":extension-contracts"))
    bundled(project(":extension-standard"))
    bundled(project(":extension-sdk"))
    bundled(project(":extension-host"))
    bundled("org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm:${providers.gradleProperty("theatronCoroutinesVersion").get()}")
    bundled("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    compileOnly(project(":extension-standard"))
    compileOnly(project(":extension-sdk"))
    compileOnly(project(":extension-host"))
    compileOnly("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    bundled("org.xerial:sqlite-jdbc:3.49.1.0")
    compileOnly(project(":module-api"))
    implementation("org.xerial:sqlite-jdbc:3.49.1.0")


    allModules(project(":modules:map"))
    allModules(project(":modules:regions"))
    allModules(project(":modules:world"))
    allModules(project(":modules:flow"))
    allModules(project(":modules:rules"))
    allModules(project(":modules:moderation"))
    allModules(project(":modules:presence"))
    allModules(project(":modules:npc"))
    allModules(project(":modules:economy"))
    allModules(project(":modules:content"))
    allModules(project(":modules:conversation"))
    allModules(project(":modules:quest"))
    allModules(project(":modules:gesture"))

    // The link probe runs `LinkClient` outside Minecraft, so what the server would have
    // provided has to be on the classpath for real here.
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation(mockBukkitCoordinate)
    testImplementation(paperApiCoordinate)
    testImplementation(project(":module-api"))
    testImplementation(project(":extension-sdk"))
    testImplementation(project(":extension-standard"))
    testImplementation(project(":extension-host"))
    // ExtensionCoordinatorTest strands a host job that ignores cancellation (the restart-required activation path).
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm:${providers.gradleProperty("theatronCoroutinesVersion").get()}")
    testImplementation(project(":fixtures:extension-probe"))
    testImplementation("org.jetbrains.kotlin:kotlin-stdlib:${rootProject.extra["kotlinRuntimeVersion"]}")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

// The resource-pack adapter is selected by source family (ADR-0134): `paper-1.21` or `paper-26`.
@Suppress("UNCHECKED_CAST")
val coreSourceFamily = (rootProject.extra["targetSourceFamily"] as (String) -> String)("core")

sourceSets.named("main") {
    java.srcDir("src/targets/$coreSourceFamily/java")
}

sourceSets.named("test") {
    java.srcDir("src/targets/$coreSourceFamily/test")
}

tasks {
    jar {
        archiveBaseName = "theatron-plugin"

        // The SPI, extension contracts, Kotlin standard library and SQLite runtime (see `bundled` above).
        dependsOn(bundled)
        from({ bundled.map { zipTree(it) } }) {
            // This is one Paper classpath JAR, not a merge of independent JPMS modules.
            // Original dependency signatures cannot describe these combined bytes either.
            exclude("module-info.class", "META-INF/versions/**/module-info.class",
                "META-INF/*.SF", "META-INF/*.RSA", "META-INF/*.DSA")
            // The bundled SDK jars carry identical license files. Keep one in the kernel.
            filesMatching("META-INF/LICENSE-theatron-extension-sdk") {
                duplicatesStrategy = DuplicatesStrategy.EXCLUDE
            }
        }

        // Feature/provider modules are separate release artifacts. Never hide them in the
        // main jar: `citizens`, `regions`, `world`, etc. must remain independently installable,
        // replaceable and entitlement/capability-gated.
    }

    processResources {
        val trackedConfig = file("src/main/resources/config.yml")
        val props = mapOf(
            "version" to project.version.toString(),
            "apiVersion" to minecraftVersion,
            "target" to targetIdentity,
            "javaRelease" to rootProject.extra["runtimeBytecodeVersion"].toString(),
        )
        inputs.properties(props)
        inputs.property("deploymentTrustRequired", deploymentTrustRequired)
        deploymentRootPublicKeyPath.orNull?.let { configuredPath ->
            file(configuredPath).takeIf(File::exists)?.let(inputs::file)
        }
        if (!deploymentRootPublicKeyPath.isPresent && localDeploymentRootPublicKey.exists()) {
            inputs.file(localDeploymentRootPublicKey)
        }
        filesMatching(listOf("paper-plugin.yml", "theatron-build.properties")) { expand(props) }

        doFirst {
            if (trackedConfig.readText().contains("-----BEGIN PUBLIC KEY-----")) {
                throw GradleException(
                    "Product Root public key must not be committed in the plugin config; " +
                        "provide it through DEPLOYMENT_PRODUCT_ROOT_PUBLIC_KEY_FILE.")
            }
        }

        doLast {
            val configuredPath = deploymentRootPublicKeyPath.orNull
            val publicKeyFile = configuredPath
                ?.let(::file)
                ?: localDeploymentRootPublicKey.takeIf(File::exists)

            if (publicKeyFile == null) {
                if (deploymentTrustRequired.get()) {
                    throw GradleException(
                        "Product Root public key file is required for this build. " +
                            "Set DEPLOYMENT_PRODUCT_ROOT_PUBLIC_KEY_FILE.")
                }
                return@doLast
            }
            if (!publicKeyFile.isFile) {
                throw GradleException(
                    "Product Root public key file does not exist: ${publicKeyFile.path}")
            }

            val publicKeyPem = publicKeyFile.readText().trimEnd()
            validateProductRootPublicKey(publicKeyPem, publicKeyFile)
            val generatedConfig = destinationDir.resolve("config.yml")
            generatedConfig.writeText(injectProductRootPublicKey(generatedConfig.readText(), publicKeyPem))
        }
    }

    /** Put every module jar in run-paper's project-local server directory. */
    val bundleModules by registering(Copy::class) {
        group = "theatron"
        description = "Copy every module jar into run/plugins/Theatron/modules/."
        from(allModules)
        into(layout.projectDirectory.dir("run/plugins/Theatron/modules"))
        // Copy's normal up-to-date check sees only the declared source jars and would skip the
        // cleanup below when a module was deleted from the build. Always reconcile this persistent
        // rehearsal directory; operator jars are preserved because cleanup is prefix-scoped.
        outputs.upToDateWhen { false }
        doFirst {
            // The run directory survives between rehearsals. Remove only first-party module jars
            // so a deleted first-party module cannot remain loaded from an older run.
            fileTree(destinationDir) { include("theatron-*.jar") }.forEach { delete(it) }
        }
    }

    runServer {
        minecraftVersion(runtimeMinecraftVersion)
        javaLauncher.set(toolchainService.launcherFor {
            languageVersion.set(JavaLanguageVersion.of(runtimeJavaVersion))
        })
        // Boot the REAL layout: kernel in plugins/, modules in plugins/Theatron/modules/.
        dependsOn(bundleModules)
    }

    /**
     * `src/test/java` holds both focused kernel integration tests and `LinkProbe`, which is a
     * `main` you run deliberately against a live engine. Gradle 9 fails the build when it finds
     * only probe sources and discovers no tests, which is a good default and the wrong one here.
     *
     * Keep these tests integration-shaped: real SQLite/filesystem for the runtime store, and
     * real wire contracts where possible. Mock-only tests do not prove this boundary.
     */
    test {
        useJUnitPlatform()
        failOnNoDiscoveredTests = false
    }

    /**
     * Exercise the real link client against a real engine, without a Minecraft server.
     *
     *   ./gradlew :core:linkProbe -Pengine=http://localhost:3000 -Pkey=<license key>
     *
     * The contract is hand-written twice — TypeScript in `packages/shared-types`, Java in
     * `link/` — so the engine's own E2E suite cannot catch the two halves disagreeing.
     * This can. See `LinkProbe` for what it does and does not prove.
     */
    register<JavaExec>("linkProbe") {
        group = "verification"
        description = "Connect to a Theatron engine with the real LinkClient and report."
        mainClass = "com.apeyron.theatron.plugin.link.LinkProbe"
        classpath = sourceSets["test"].runtimeClasspath
        systemProperty("theatron.engine", project.findProperty("engine") ?: "http://localhost:3000")
        systemProperty("theatron.key", project.findProperty("key") ?: "")
        systemProperty("theatron.seconds", project.findProperty("seconds") ?: "15")
    }
}

fun validateProductRootPublicKey(pem: String, source: File) {
    try {
        require(pem.startsWith("-----BEGIN PUBLIC KEY-----"))
        require(pem.endsWith("-----END PUBLIC KEY-----"))
        val der = Base64.getDecoder().decode(
            pem.replace(Regex("-----BEGIN [^-]+-----|-----END [^-]+-----|\\s"), ""))
        val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(der))
        require(key is ECPublicKey && key.params.curve.field.fieldSize == 256)
    } catch (error: Exception) {
        throw GradleException(
            "Product Root public key must be a valid ECDSA P-256 SPKI PEM: ${source.path}",
            error,
        )
    }
}

fun injectProductRootPublicKey(config: String, pem: String): String {
    val pattern = Regex("""(?m)^product-root-public-key:[^\n]*(?:\n(?:[ \t].*|[ \t]*))*\n?""")
    val match = pattern.find(config)
        ?: throw GradleException("Plugin config is missing product-root-public-key.")
    val block = buildString {
        appendLine("product-root-public-key: |")
        pem.lineSequence().forEach { appendLine("  $it") }
        appendLine()
    }
    return config.replaceRange(match.range, block)
}

// Coordinator integration tests consume the same independently built extension as the live probe.
tasks.test {
    dependsOn(":extensions:example:build")
    val example = project(":extensions:example").layout.buildDirectory.dir("libs")
    systemProperty("theatron.exampleJar", example.get().file("theatron-example-$targetIdentity.jar").asFile.absolutePath)
    systemProperty("theatron.exampleRelease", example.get().file("theatron-example-$targetIdentity.release.json").asFile.absolutePath)
    inputs.dir(example)
}

tasks.test { systemProperty("theatron.snapshotFixtures", rootProject.file("../../specs/fixtures/runtime-snapshot").absolutePath) }

// Local extension tests pin the plugin's report to the fixture the Engine reads, and load a second, independently built extension.
tasks.test {
    val fixtures = rootProject.file("../../specs/fixtures/extensions")
    inputs.dir(fixtures).withPathSensitivity(PathSensitivity.RELATIVE)
    systemProperty("theatron.extensionFixtures", fixtures.absolutePath)
    val itemProbe = project(":fixtures:item-extension")
    dependsOn("${itemProbe.path}:build")
    systemProperty("theatron.itemProbeJar", itemProbe.layout.buildDirectory.file("libs/item-extension-probe-$targetIdentity.jar").get().asFile.absolutePath)
    inputs.files(itemProbe.layout.buildDirectory.dir("libs"))
}
