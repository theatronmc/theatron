/*
 * Root build — shared configuration only. Nothing is compiled here: the kernel is `:core`,
 * the SPI is `:module-api`, and every capability and feature is a jar under `:modules:`
 * (ADR-0053).
 */

import java.util.Properties
import java.util.zip.ZipFile
import java.security.MessageDigest
import groovy.json.JsonSlurper
import org.jetbrains.kotlin.gradle.dsl.KotlinJvmProjectExtension
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.dsl.abi.ExperimentalAbiValidation
import org.gradle.api.publish.maven.tasks.AbstractPublishToMaven
import com.apeyron.theatron.gradle.extension.TheatronExtension

plugins {
    java
    kotlin("jvm") apply false
    id("com.apeyron.theatron.extension") apply false
}

fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
        val buffer = ByteArray(8192)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

fun moduleId(descriptor: File): String {
    val match = Regex("(?m)^id:\\s*([a-z0-9][a-z0-9-]*)\\s*$").find(descriptor.readText())
        ?: throw GradleException("Module descriptor has no valid id: ${descriptor.path}")
    return match.groupValues[1]
}

// Aggregator only: a root jar has no Paper descriptor and must never reach run/plugins.
tasks.named<Jar>("jar") {
    enabled = false
}

// One committed target selects the exact Paper API, JDK, bytecode level and isolated output tree.
// Publication builds every target explicitly; the default is only the local 1.21.4 convenience.
val targetMatrix = JsonSlurper().parse(file("targets.json")) as Map<*, *>
@Suppress("UNCHECKED_CAST")
val targetDefinitions = targetMatrix["targets"] as List<Map<String, Any>>
val targetName = providers.gradleProperty("target").orElse("paper-1.21.4").get()
val selectedTarget = targetDefinitions.singleOrNull { it["name"] == targetName }
    ?: throw GradleException("Unknown plugin target '$targetName'; choose one from targets.json")
val minecraftVersion by extra(selectedTarget["minecraftVersion"] as String)
val targetIdentity by extra(targetName)
val runtimeMinecraftVersion by extra(minecraftVersion)
// Exact-lane facts every target jar embeds instead of literals in adapter code (ADR-0134).
val targetProtocol by extra((selectedTarget["protocol"] as Number).toInt())
val targetPackFormat by extra((selectedTarget["packFormat"] as Number).toInt())
val targetPackFormatMinor by extra((selectedTarget["packFormatMinor"] as Number).toInt())
// Which build-selected source family each owning module compiles: `src/targets/<family>/…`.
// Families follow API seams (the player watcher split at 1.21.9), not Minecraft lines.
@Suppress("UNCHECKED_CAST")
val targetSource by extra(selectedTarget["source"] as Map<String, String>)
// Documented defects of the lane's MockBukkit build; a test that needs the behaviour is skipped there by name.
@Suppress("UNCHECKED_CAST")
val targetMockBukkitGaps by extra((selectedTarget["mockBukkitGaps"] as? List<String>) ?: emptyList<String>())
fun targetSourceFamily(module: String): String = targetSource[module]
    ?: throw GradleException("targets.json: $targetName names no source family for '$module'")
extra["targetSourceFamily"] = ::targetSourceFamily
val paperApiCoordinate by extra(selectedTarget["paperApi"] as String)
val paperApiSha256 = selectedTarget["paperApiSha256"] as? String
if (targetName in setOf("paper-1.21.4", "paper-26.2")) {
    require(paperApiSha256 != null && !paperApiCoordinate.endsWith("-SNAPSHOT")) {
        "Community target $targetName requires a fixed Paper API and checksum"
    }
}
val paperApiVersion by extra(paperApiCoordinate.substringAfterLast(':'))
val mockBukkitCoordinate by extra(
    selectedTarget["mockBukkit"] as? String
        ?: throw GradleException("dependency-unavailable: no exact MockBukkit coordinate for $targetName")
)
val javaToolchainVersion = (selectedTarget["jdk"] as Number).toInt()
val javaReleaseVersion = (selectedTarget["javaRelease"] as Number).toInt()
val runtimeJavaVersion by extra(javaToolchainVersion)
val runtimeBytecodeVersion by extra(javaReleaseVersion)
val kotlinRuntimeVersion by extra(providers.gradleProperty("theatronKotlinVersion").get())

layout.buildDirectory.set(layout.projectDirectory.dir("build/targets/$targetName"))

/*
 * The pinned provider coordinates. They live here so the whole matrix is reviewable in one
 * diff, but each is consumed by exactly ONE module — `checkModuleBoundaries` fails the build
 * if a provider type is imported outside it, which is how ADR-0017's "one class may import a
 * Citizens type" stops being a convention nobody can check.
 */
// Runtime provisioning pins Citizens per exact Minecraft version (dependencies.yml). Maven publishes
// only mutable SNAPSHOT API coordinates, so every target, in CI too, compiles against this oldest
// supported API baseline; `-PcitizensVersion=<version>` overrides it for a local compatibility compile.
val citizensVersion by extra(
    providers.gradleProperty("citizensVersion").orElse("2.0.37-SNAPSHOT").get())
val dynmapApiVersion by extra("3.7-beta-6")
val vaultApiVersion by extra("1.7.1")
val packetEventsVersion by extra("2.13.0")
val luckPermsApiVersion by extra("5.5")
val placeholderApiVersion by extra("2.12.3")
// Bedrock Support (ADR-0147) — consumed ONLY by `:modules:bedrock`. GeyserMC publishes its APIs as
// SNAPSHOTs only, so these are the exact timestamped builds, not the moving `-SNAPSHOT` alias.
val geyserApiVersion by extra("2.11.3-20260923.093209-12")
val floodgateApiVersion by extra("2.2.5-20260917.145236-21")
val viaVersionApiVersion by extra("5.12.0")
val publicationLane = (selectedTarget["publishableFor"] as List<*>).isNotEmpty()
val worldGuardVersion by extra(
    selectedTarget["worldGuardApi"] as? String
        ?: if (publicationLane) throw GradleException(
            "dependency-unavailable: publication target $targetName has no exact WorldGuard API pin")
        else "7.0.13"
)
val worldEditVersion by extra(
    selectedTarget["worldEditApi"] as? String
        ?: if (publicationLane) throw GradleException(
            "dependency-unavailable: publication target $targetName has no exact WorldEdit API pin")
        else "7.3.9"
)

val sdkProjects = listOf("extension-standard", "extension-sdk", "extension-tooling", "extension-contracts")

val sdkRoot = file("../extension-sdk/apps/plugin")
val sdkVersion = Properties().apply {
    sdkRoot.resolve("gradle.properties").reader().use(::load)
}.getProperty("version")

allprojects {
    group = "com.apeyron.theatron"
    version = if (name in sdkProjects) sdkVersion else rootProject.version
    if (this != rootProject) {
        val projectKey = path.removePrefix(":").replace(':', '/')
        layout.buildDirectory.set(rootProject.layout.projectDirectory.dir("build/targets/$targetName/projects/$projectKey"))
    }
}

subprojects {
    apply(plugin = "java")

    repositories {
        mavenCentral()
        maven("https://repo.papermc.io/repository/maven-public/")
        // Citizens — consumed ONLY by `:modules:npc` (ADR-0017 rule 2).
        maven("https://maven.citizensnpcs.co/repo")
        // Dynmap — consumed ONLY by `:modules:map` (ADR-0028).
        maven("https://repo.mikeprimm.com/")
        // Vault — consumed ONLY by `:modules:economy`.
        maven("https://jitpack.io")
        // PacketEvents — consumed ONLY by `:modules:ui`, `:modules:bedrock`, `:modules:hud`, `:modules:gesture` and
// content's `PacketEventsBedPresentation`.
        maven("https://repo.codemc.io/repository/maven-releases/")
        // WorldGuard + WorldEdit — consumed ONLY by `:modules:regions`, like Citizens by `npc`.
        maven("https://maven.enginehub.org/repo/")
        // PlaceholderAPI — consumed ONLY by `:modules:quest` as an optional adapter.
        maven("https://repo.extendedclip.com/releases/")
        // Geyser + Floodgate APIs, and ViaVersion's — consumed ONLY by `:modules:bedrock`.
        maven("https://repo.opencollab.dev/main/")
        maven("https://repo.viaversion.com/")
    }

    dependencies {
        // `compileOnly` because the server provides all of it at runtime — including Gson,
        // which paper-api declares at compile scope. Nothing is shaded into any jar we ship:
        // a shaded library is weight on every download and a chance to collide with whatever
        // the plugin next to us shaded, which surfaces as *that* plugin breaking.
        "compileOnly"(paperApiCoordinate)
    }

    paperApiSha256?.let { expected ->
        val paperApi = configurations.named("compileClasspath").get().incoming.artifactView {
            componentFilter { it is ModuleComponentIdentifier && it.group == "io.papermc.paper" && it.module == "paper-api" }
        }.files
        val verifyPaperApi = tasks.register("verifyPaperApi") {
            inputs.files(paperApi)
            doLast {
                check(sha256(paperApi.singleFile) == expected) {
                    "Unexpected Paper API checksum for $targetName"
                }
            }
        }
        tasks.matching { it.name == "compileJava" || it.name == "compileKotlin" }.configureEach {
            dependsOn(verifyPaperApi)
        }
    }

    extensions.configure<JavaPluginExtension> {
        toolchain.languageVersion = JavaLanguageVersion.of(javaToolchainVersion)
    }

    extensions.configure<SourceSetContainer> {
        named("test") {
            resources.srcDir(rootProject.layout.projectDirectory.dir("../../specs/fixtures/resource-pack"))
            // Sprint 134 Ticket 04: the drop-sampling fixture shared with packages/shared-types's validator tests.
            resources.srcDir(rootProject.layout.projectDirectory.dir("../../specs/fixtures/items"))
        }
    }

    tasks.withType<JavaCompile>().configureEach {
        options.encoding = "UTF-8"
        options.release = javaReleaseVersion
    }

    plugins.withId("org.jetbrains.kotlin.jvm") {
        extensions.configure<KotlinJvmProjectExtension> {
            jvmToolchain(javaToolchainVersion)
            compilerOptions.jvmTarget.set(JvmTarget.fromTarget(javaReleaseVersion.toString()))
        }
        dependencies {
            "compileOnly"("org.jetbrains.kotlin:kotlin-stdlib:$kotlinRuntimeVersion")
            "testImplementation"("org.jetbrains.kotlin:kotlin-stdlib:$kotlinRuntimeVersion")
        }
    }

    // The same release target rebuilt from the same checkout must have the same digest. ZIP entry
    // mtimes and filesystem traversal order are not part of the artifact's identity.
    tasks.withType<Jar>().configureEach {
        isPreserveFileTimestamps = false
        isReproducibleFileOrder = true
    }

    /*
     * Every module compiles against the SPI and nothing else of ours. It does NOT compile
     * against `:core`: a module that can see the kernel's internals would start using them,
     * and the seam ADR-0053 §1 draws would last exactly one sprint.
     *
     * `compileOnly`, never `implementation` — the API classes travel inside the KERNEL jar and
     * are loaded by the kernel's classloader. A module that packaged its own copy would get a
     * second `NpcProvider` type and a `ClassCastException` in someone else's world; the loader
     * refuses such a jar at load time, and this scope is why it never gets built in the first
     * place.
     */
    if (path.startsWith(":modules:")) {
        dependencies {
            "compileOnly"(project(":module-api"))
        }
        tasks.named<Jar>("jar") {
            // A stable filename: the operator sees `theatron-npc.jar` in their modules
            // folder, and `/theatron modules` reports the version from the descriptor inside.
            archiveFileName.set(
                "theatron-${moduleId(file("src/main/resources/theatron-module.yml"))}-$targetName.jar")
        }
        tasks.named<ProcessResources>("processResources") {
            inputs.property("theatronModuleVersion", project.version.toString())
            inputs.property("theatronTarget", targetName)
            filesMatching("theatron-module.yml") {
                expand(mapOf(
                    "version" to project.version.toString(),
                    "minecraftVersion" to minecraftVersion,
                    "target" to targetName,
                ))
            }
        }
    }

    /*
     * First-party extension packages use the same plugin as external authors. Here the SDK
     * coordinates it adds resolve to the projects in this build, the target follows `-Ptarget`, and
     * packages may also compile against the module API, which is not published.
     */
    plugins.withId("com.apeyron.theatron.extension") {
        extensions.configure<TheatronExtension> { target.set(targetName) }
        configurations.configureEach {
            resolutionStrategy.dependencySubstitution {
                sdkProjects.forEach { substitute(module("com.apeyron.theatron:$it")).using(project(":$it")) }
            }
        }
        dependencies {
            "compileOnly"(project(":module-api"))
            "testImplementation"(project(":module-api"))
            "testImplementation"(platform("org.junit:junit-bom:5.12.2"))
            "testImplementation"("org.junit.jupiter:junit-jupiter")
            "testRuntimeOnly"("org.junit.platform:junit-platform-launcher")
        }
        tasks.withType<Test>().configureEach { useJUnitPlatform() }
    }

    // Gradle creates `:modules` as an intermediate project for the nested module projects.
    // It has no sources or descriptor and must not emit a misleading empty modules-*.jar.
    if (path == ":modules" || path == ":extensions" || path == ":fixtures") {
        tasks.named<Jar>("jar") {
            enabled = false
        }
    }
}

val checkModuleBoundaries by tasks.registering {
    group = "verification"
    description = "Reject provider imports outside their adapter module and shaded module API classes."

    val providerRules = mapOf(
        "net.citizensnpcs" to listOf(project(":modules:npc").projectDir),
        "org.dynmap" to listOf(project(":modules:map").projectDir),
        "net.milkbowl" to listOf(project(":modules:economy").projectDir),
        "com.github.retrooper.packetevents" to listOf(
            project(":modules:ui").projectDir,
            project(":modules:bedrock").projectDir,
            project(":modules:hud").projectDir,
            projectDir.resolve("provider-probes/packetevents"),
            project(":modules:gesture").projectDir,
            // Furniture beds' presentation only: this one file, loaded behind a class-name check (ContentBedSupport).
            project(":modules:content").projectDir.resolve(
                "src/main/java/com/apeyron/theatron/module/content/PacketEventsBedPresentation.java")),
        "com.sk89q.worldguard" to listOf(project(":modules:regions").projectDir),
        "com.sk89q.worldedit" to listOf(project(":modules:regions").projectDir),
        // The probe extension of the provider rehearsal calls the API on purpose, as an outside author would.
        "net.luckperms" to listOf(project(":modules:permissions").projectDir, project(":fixtures:luckperms-probe").projectDir),
        "me.clip.placeholderapi" to listOf(project(":modules:quest").projectDir),
        "org.geysermc" to listOf(project(":modules:bedrock").projectDir),
        "com.viaversion" to listOf(project(":modules:bedrock").projectDir),
    )
    val moduleProjects = subprojects.filter { it.path.startsWith(":modules:") }
    dependsOn(":core:jar", moduleProjects.map { "${it.path}:jar" })

    doLast {
        val violations = mutableListOf<String>()

        // UI and HUD remain separate runtime jars, but their shared PacketEvents
        // capability must have exactly one source implementation so the two probes cannot drift.
        val packetEventsProbeEntry =
            "com/apeyron/theatron/provider/packetevents/PacketEventsProviderProbe.class"
        val packetEventsProbeSources = fileTree(projectDir) {
            include("**/PacketEventsProviderProbe.java")
            exclude("**/build/**")
        }.files
        val canonicalPacketEventsProbe = projectDir.resolve(
            "provider-probes/packetevents/src/main/java/" +
                "com/apeyron/theatron/provider/packetevents/PacketEventsProviderProbe.java")
        if (packetEventsProbeSources != setOf(canonicalPacketEventsProbe)) {
            violations += "PacketEvents provider probe must have one canonical source at " +
                canonicalPacketEventsProbe.relativeTo(projectDir)
        }
        listOf(project(":modules:ui"), project(":modules:hud")).forEach { consumer ->
            val moduleJar = consumer.tasks.named<Jar>("jar").get().archiveFile.get().asFile
            val packagedProbeEntries = ZipFile(moduleJar).use { archive ->
                archive.entries().asSequence()
                    .map { it.name }
                    .filter { it.endsWith("/PacketEventsProviderProbe.class") }
                    .toSet()
            }
            if (packagedProbeEntries != setOf(packetEventsProbeEntry)) {
                violations += "${consumer.path} must package only the canonical PacketEvents " +
                    "provider probe; found $packagedProbeEntries"
            }
        }

        providerRules.forEach { (providerPackage, allowedRoots) ->
            fileTree(projectDir) {
                include("**/src/**/*.java", "**/src/**/*.kt")
                exclude("**/build/**")
            }.forEach { source ->
                val relativeSource = source.relativeTo(projectDir).invariantSeparatorsPath
                if (allowedRoots.none { source.toPath().startsWith(it.toPath()) } &&
                    source.readText().contains("import $providerPackage")) {
                    violations += "${source.relativeTo(projectDir)} imports $providerPackage outside " +
                        allowedRoots.joinToString(" or ") { it.relativeTo(projectDir).toString() }
                }
            }
        }

        // ADR-0151: features never draw. Chat transport, chat/dialogue packets and the renderer-side
        // UI contracts (Viewer Traits, profile facts, renderer contributions, the shared controls)
        // belong to the renderers in `ui` and `bedrock`; a feature only asks `Ui` for a primitive.
        // Bedrock forms need no entry: `org.geysermc` is already confined to `bedrock` above.
        val presentationOwners = listOf(
            project(":modules:ui").projectDir,
            project(":modules:bedrock").projectDir,
            project(":module-api").projectDir.resolve("src/main/java/com/apeyron/theatron/api/ui"),
            project(":module-api").projectDir.resolve("src/test/java/com/apeyron/theatron/api/ui"),
            projectDir.resolve("provider-probes/packetevents"),
        )
        val presentationSymbols = listOf(
            "ChatTransport", "PlayerChatHistory", "WrapperPlayServerChatMessage",
            "WrapperPlayServerSystemChatMessage", "WrapperPlayServerDisguisedChat", "WrapperPlayServerShowDialog",
            "SYSTEM_CHAT_MESSAGE", "DISGUISED_CHAT", "CHAT_MESSAGE", "SHOW_DIALOG",
            "ViewerTrait", "ViewerFacts", "UiRenderers", "PromptRenderer", "PromptInput",
        )
        fileTree(projectDir) {
            include("**/src/**/*.java", "**/src/**/*.kt")
            exclude("**/build/**")
        }.forEach { source ->
            if (presentationOwners.none { source.toPath().startsWith(it.toPath()) }) {
                val text = source.readText()
                presentationSymbols
                    .filter { Regex("\\b" + Regex.escape(it) + "\\b").containsMatchIn(text) }
                    .forEach { symbol ->
                        violations += "${source.relativeTo(projectDir)} references $symbol, which only the ui " +
                            "and bedrock renderers may use (ADR-0151)"
                    }
            }
        }

        // Gesture is a portable gameplay contract. It must never acquire a provider, Bukkit entity,
        // kernel, renderer or transport type merely because its implementation module has one.
        val gestureApiSources = listOf(":module-api", ":extension-contracts").map {
            fileTree(project(it).projectDir.resolve("src/main/java/com/apeyron/theatron/api/gesture")) {
                include("**/*.java")
            }
        }.reduce(FileTree::plus)
        val forbiddenGestureApiReferences = listOf(
            "net.citizensnpcs.",
            "com.github.retrooper.packetevents.",
            "net.minecraft.",
            "org.bukkit.",
            "com.apeyron.theatron.module.",
            "com.apeyron.theatron.plugin.",
        )
        gestureApiSources.forEach { source ->
            val contents = source.readText()
            forbiddenGestureApiReferences
                .filter(contents::contains)
                .forEach { reference ->
                    violations += "${source.relativeTo(projectDir)} makes the Gesture API depend on $reference"
                }
        }

        val kernelSources = fileTree(project(":core").projectDir.resolve("src/main")) {
            include("**/*.java", "**/*.kt")
        }
        val forbiddenKernelSymbols = listOf(
            "CitizensNpcProvider", "DynmapMapProvider", "ModerationRuntime", "RegionRuntime",
            "PointRuntime", "ConversationRuntime", "Commands.literal(\"map\")",
            "Commands.literal(\"points\")", "Commands.literal(\"npc\")",
            "Commands.literal(\"conversation\")", "Commands.literal(\"modules\")",
        )
        kernelSources.forEach { source ->
            forbiddenKernelSymbols.forEach { symbol ->
                if (source.readText().contains(symbol)) {
                    violations += "${source.relativeTo(projectDir)} retains forbidden kernel product symbol $symbol"
                }
            }
        }
        fileTree(project(":modules:regions").projectDir.resolve("src/main")) {
            include("**/*.java", "**/*.kt")
        }.forEach { source ->
            if (source.readText().contains("import com.fastasyncworldedit")) {
                violations += "${source.relativeTo(projectDir)} imports FAWE-specific APIs; Regions must use public WorldEdit"
            }
        }
        val packApiCalls = listOf(
            ".setResourcePack(", ".addResourcePack(", ".sendResourcePacks(",
            ".removeResourcePack", ".clearResourcePacks(",
        )
        fileTree(projectDir) {
            include("**/src/main/**/*.java")
            exclude("**/build/**")
        }.forEach { source ->
            val isSelectedAdapter = source.invariantSeparatorsPath.contains("/core/src/targets/")
                && source.name == "TargetResourcePackAdapter.java"
            if (packApiCalls.any(source.readText()::contains) && !isSelectedAdapter) {
                violations += "${source.relativeTo(projectDir)} calls the Paper resource-pack API outside the selected target adapter"
            }
        }
        val removedPackAuthority = listOf(
            "PackGenerator.java", "PackPublication.java", "PackDispatcher.java",
            "ContentPackRegistry.java", "ResourcePackContributor.java", "ResourcePackRegistry.java",
            "ResourcePackSink.java", "HudPackContributor.java", "ContentApplyHandler.java",
        )
        fileTree(projectDir) { include("**/src/main/**") }.forEach { file ->
            if (file.name in removedPackAuthority) {
                violations += "${file.relativeTo(projectDir)} retains removed plugin-side pack authority"
            }
        }
        listOf(
            project(":modules:content").projectDir.resolve("src/main/resources/defaults"),
            rootProject.projectDir.resolve("modules/hud/src/main/resources/defaults"),
        ).filter(File::exists).forEach { directory ->
            violations += "${directory.relativeTo(projectDir)} retains bundled authoring/default pack resources"
        }
        val paperManifest = project(":core").projectDir.resolve("src/main/resources/paper-plugin.yml")
            .readText().replace("\r\n", "\n")
        val citizensOrdering = """
            dependencies:
              server:
                Citizens:
                  load: BEFORE
                  required: false
                  join-classpath: false
        """.trimIndent()
        if (!paperManifest.contains(citizensOrdering)) {
            violations += "core paper-plugin.yml must declare Citizens as optional BEFORE ordering without classpath joining"
        }
        listOf("dynmap", "packetevents").forEach { provider ->
            if (paperManifest.contains(provider, ignoreCase = true)) {
                violations += "core paper-plugin.yml declares feature provider $provider"
            }
        }
        listOf("FastAsyncWorldEdit", "WorldEdit", "WorldGuard", "LuckPerms").forEach { provider ->
            val ordering = "    $provider:\n      load: BEFORE\n      required: false\n      join-classpath: false"
            if (!paperManifest.contains(ordering)) {
                violations += "core paper-plugin.yml must declare $provider as optional BEFORE ordering without classpath joining"
            }
        }

        moduleProjects.forEach { module ->
            module.tasks.named<Jar>("jar").get().archiveFile.get().asFile.let { jar ->
                ZipFile(jar).use { zip ->
                    if (zip.entries().asSequence().any { it.name.startsWith("com/apeyron/theatron/api/") }) {
                        violations += "${jar.relativeTo(projectDir)} contains a shaded com.apeyron.theatron.api class"
                    }
                    val descriptor = zip.getInputStream(zip.getEntry("theatron-module.yml"))
                        .bufferedReader().readText()
                    if (!descriptor.contains("minecraft-versions: [\"$minecraftVersion\"]")) {
                        violations += "${jar.relativeTo(projectDir)} does not declare only Minecraft $minecraftVersion"
                    }
                    if (!descriptor.contains("target: $targetName")) {
                        violations += "${jar.relativeTo(projectDir)} does not declare target $targetName"
                    }
                }
            }
        }

        val coreJar = project(":core").tasks.named<Jar>("jar").get().archiveFile.get().asFile
        ZipFile(coreJar).use { zip ->
            val paper = zip.getInputStream(zip.getEntry("paper-plugin.yml")).bufferedReader().readText()
            if (!paper.contains("api-version: '$minecraftVersion'")) {
                violations += "${coreJar.relativeTo(projectDir)} has the wrong Paper api-version"
            }
            val identity = zip.getInputStream(zip.getEntry("theatron-build.properties"))
                .bufferedReader().readText()
            if (!identity.contains("target=$targetName") ||
                !identity.contains("minecraftVersion=$minecraftVersion")) {
                violations += "${coreJar.relativeTo(projectDir)} has inconsistent build identity"
            }
        }

        if (violations.isNotEmpty()) {
            throw GradleException("Module boundary violations:\n - " + violations.joinToString("\n - "))
        }
    }
}

tasks.named("check") {
    dependsOn(checkModuleBoundaries, ":extension-standard:check", ":extension-sdk:check", ":extension-tooling:check", ":extension-host:check")
    dependsOn(subprojects.filter { it.path.startsWith(":extensions:") }.map { "${it.path}:check" })
}

val exportModules by tasks.registering {
    group = "distribution"
    description = "Export every Theatron module as its own jar with a SHA-256 manifest."

    val moduleProjects = subprojects.filter { it.path.startsWith(":modules:") }.sortedBy { it.name }
    val exportDirectory = layout.buildDirectory.dir("distributions/modules")
    dependsOn(moduleProjects.map { "${it.path}:jar" })
    outputs.dir(exportDirectory)
    // The inputs are jars produced by tasks in other projects. Gradle cannot infer that relation
    // from the doLast copy below, so never reuse an old export directory after a module changed.
    outputs.upToDateWhen { false }

    doLast {
        val destination = exportDirectory.get().asFile
        destination.mkdirs()
        destination.listFiles()?.filter { it.isFile }?.forEach { it.delete() }

        val exported = moduleProjects.map { module ->
            val source = module.tasks.named<Jar>("jar").get().archiveFile.get().asFile
            val target = destination.resolve(source.name)
            source.copyTo(target, overwrite = true)
            target
        }

        val expectedNames = moduleProjects.map {
            it.tasks.named<Jar>("jar").get().archiveFile.get().asFile.name
        }.toSet()
        val actualNames = exported.map { it.name }.toSet()
        check(actualNames == expectedNames && exported.size == moduleProjects.size) {
            "Module export is incomplete: expected $expectedNames, got $actualNames"
        }

        exported.forEach { jar ->
            ZipFile(jar).use { zip ->
                check(zip.getEntry("theatron-module.yml") != null) {
                    "${jar.name} is not a module: missing theatron-module.yml"
                }
                check(zip.entries().asSequence().any { it.name.endsWith(".class") }) {
                    "${jar.name} is empty: it contains no module implementation classes"
                }
            }
        }

        destination.resolve("SHA256SUMS").writeText(
            exported.joinToString("\n", postfix = "\n") { "${sha256(it)}  ${it.name}" }
        )
    }
}

val exportReleaseModules by tasks.registering {
    group = "distribution"
    description = "Export every shippable module jar (the canary is test-only)."
    dependsOn(exportModules)

    val releaseDirectory = layout.buildDirectory.dir("distributions/release-modules")
    outputs.dir(releaseDirectory)
    outputs.upToDateWhen { false }

    doLast {
        val source = layout.buildDirectory.dir("distributions/modules").get().asFile
        val destination = releaseDirectory.get().asFile
        destination.mkdirs()
        destination.listFiles()?.filter { it.isFile }?.forEach { it.delete() }
        source.listFiles()
            ?.filter { it.isFile && it.name != "theatron-canary-$targetName.jar" }
            ?.forEach { it.copyTo(destination.resolve(it.name), overwrite = true) }
    }
}

val assemblePluginDistribution by tasks.registering {
    group = "distribution"
    description = "Export the main Paper plugin to build/libs and external modules to build/libs/modules."
    dependsOn(":core:jar", exportReleaseModules)

    // Keep the conventional Gradle hand-off location. `./gradlew build` leaves exactly the
    // installable main jar here and the independently installable feature jars one level below.
    val destinationDirectory = layout.buildDirectory.dir("libs")
    outputs.dir(destinationDirectory)
    outputs.upToDateWhen { false }

    doLast {
        val destination = destinationDirectory.get().asFile
        val modulesDestination = destination.resolve("modules")
        destination.mkdirs()
        modulesDestination.mkdirs()
        destination.listFiles()?.filter { it.isFile }?.forEach { it.delete() }
        modulesDestination.listFiles()?.filter { it.isFile }?.forEach { it.delete() }

        val coreJar = project(":core").tasks.named<Jar>("jar").get().archiveFile.get().asFile
        val kernel = destination.resolve("theatron-plugin-$targetName.jar")
        coreJar.copyTo(kernel, overwrite = true)

        val modules = layout.buildDirectory.dir("distributions/release-modules").get().asFile
            .listFiles()
            ?.filter { it.isFile && it.extension == "jar" }
            ?.sortedBy { it.name }
            ?.map { source -> modulesDestination.resolve(source.name).also { source.copyTo(it, overwrite = true) } }
            ?: emptyList()

        check(modules.isNotEmpty()) { "Plugin distribution contains no release modules" }
        destination.resolve("SHA256SUMS").writeText("${sha256(kernel)}  ${kernel.name}\n")
        modulesDestination.resolve("SHA256SUMS").writeText(
            modules.joinToString("\n", postfix = "\n") { "${sha256(it)}  ${it.name}" }
        )
        modulesDestination.resolve("MODULES").writeText(
            modules.joinToString("\n", postfix = "\n") {
                it.name.removePrefix("theatron-").removeSuffix("-$targetName.jar")
            }
        )
    }
}

/*
 * First-party extension packages for the release pipeline (ADR-0114): every `:extensions:*` except
 * the internal example, each with its release envelope and catalog entry, under `libs/extensions/`.
 * The tag pipeline admits them into the extension catalog. They are never copied into the kernel
 * or the module distribution.
 */
val releaseExtensionProjects = subprojects
    .filter { it.path.startsWith(":extensions:") && it.path != ":extensions:example" }
    .sortedBy { it.name }

val exportReleaseExtensions by tasks.registering {
    group = "distribution"
    description = "Export every shippable extension package with its release envelope and catalog entry."
    dependsOn(releaseExtensionProjects.flatMap { listOf("${it.path}:writeExtensionRelease", "${it.path}:writeExtensionCatalogEntry") })
    val exportDirectory = layout.buildDirectory.dir("libs/extensions")
    outputs.dir(exportDirectory)
    outputs.upToDateWhen { false }

    doLast {
        val destination = exportDirectory.get().asFile
        destination.deleteRecursively()
        destination.mkdirs()
        releaseExtensionProjects.forEach { extension ->
            val jar = extension.tasks.named<Jar>("jar").get().archiveFile.get().asFile
            val packageDirectory = destination.resolve(extension.name).apply { mkdirs() }
            jar.copyTo(packageDirectory.resolve(jar.name), overwrite = true)
            jar.resolveSibling("${jar.nameWithoutExtension}.release.json")
                .copyTo(packageDirectory.resolve("extension-release.json"), overwrite = true)
            jar.resolveSibling("${jar.nameWithoutExtension}.catalog.json")
                .copyTo(packageDirectory.resolve("extension-catalog.json"), overwrite = true)
        }
        destination.resolve("EXTENSIONS").writeText(releaseExtensionProjects.joinToString("\n", postfix = "\n") { it.name })
    }
}

// The lanes a release core version publishes, one per line: CI iterates this instead of naming lanes
// (Sprint 178). `-PreleaseVersion=0.3.5` selects; the default is the base version in gradle.properties.
val publishableTargets by tasks.registering {
    group = "help"
    description = "Print the exact targets publishable for a release core version, one per line."
    val releaseVersion = providers.gradleProperty("releaseVersion")
        .orElse(project.version.toString().removeSuffix("-SNAPSHOT"))
    val names = targetDefinitions
        .filter { (it["publishableFor"] as List<*>).contains(releaseVersion.get()) }
        .map { it["name"] as String }
    doLast {
        if (names.isEmpty()) throw GradleException("No target is publishable for ${releaseVersion.get()}; edit targets.json")
        names.forEach(::println)
    }
}

val writeTargetManifest by tasks.registering {
    group = "distribution"
    description = "Record target inputs, source commit and Java/Kotlin production-source digest."
    dependsOn(assemblePluginDistribution)
    val output = layout.buildDirectory.file("libs/target-manifest.json")
    outputs.file(output)
    outputs.upToDateWhen { false }
    doLast {
        val jvmSources = fileTree(projectDir) {
            include("**/src/main/java/**/*.java", "**/src/main/java/**/*.kt",
                "**/src/main/kotlin/**/*.kt", "**/src/main/kotlin/**/*.java")
            exclude("**/build/**")
        }.files.sortedBy { it.relativeTo(projectDir).invariantSeparatorsPath }
        val digest = MessageDigest.getInstance("SHA-256")
        jvmSources.forEach { source ->
            digest.update(source.relativeTo(projectDir).invariantSeparatorsPath.toByteArray())
            digest.update(0)
            digest.update(source.readBytes())
            digest.update(0)
        }
        val jvmSourceSha256 = digest.digest().joinToString("") { "%02x".format(it) }
        val sourceCommit = providers.environmentVariable("CI_COMMIT_SHA").orNull
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: providers.exec {
                commandLine("git", "rev-parse", "HEAD")
                workingDir(rootProject.projectDir.resolve("../.."))
            }.standardOutput.asText.get().trim()
        val json = groovy.json.JsonOutput.prettyPrint(groovy.json.JsonOutput.toJson(mapOf(
            "schemaVersion" to 1,
            "target" to targetName,
            "minecraftVersion" to minecraftVersion,
            "requiredJavaVersion" to javaToolchainVersion,
            "paperApiCoordinate" to paperApiCoordinate,
            "paperBuild" to selectedTarget["paperBuild"],
            "paperServerSha256" to selectedTarget["paperServerSha256"],
            "sourceCommit" to sourceCommit,
            "jvmSourceSha256" to jvmSourceSha256,
        )))
        output.get().asFile.writeText("$json\n")
    }
}

val checkTargetArtifacts by tasks.registering {
    group = "verification"
    description = "Verify target bytecode, metadata, inventory, checksums and manifest consistency."
    dependsOn(writeTargetManifest, exportReleaseExtensions)
    doLast {
        val libs = layout.buildDirectory.dir("libs").get().asFile
        val kernel = libs.resolve("theatron-plugin-$targetName.jar")
        check(kernel.isFile) { "Missing target kernel ${kernel.path}" }
        ZipFile(kernel).use { zip ->
            val entry = zip.getEntry("com/apeyron/theatron/plugin/BuildIdentity.class")
                ?: throw GradleException("Kernel has no BuildIdentity bytecode")
            val header = zip.getInputStream(entry).readNBytes(8)
            val classMajor = ((header[6].toInt() and 0xff) shl 8) or (header[7].toInt() and 0xff)
            val expectedMajor = javaReleaseVersion + 44
            check(classMajor == expectedMajor) {
                "Kernel classfile major is $classMajor; target Java $javaReleaseVersion requires $expectedMajor"
            }
        }

        val modulesDirectory = libs.resolve("modules")
        val inventory = modulesDirectory.resolve("MODULES").readLines().filter(String::isNotBlank).sorted()
        val jars = modulesDirectory.listFiles()?.filter { it.extension == "jar" }?.sortedBy { it.name } ?: emptyList()
        check(jars.none { it.name.contains("canary") }) { "Release inventory contains the test-only canary" }
        check(jars.map { it.name.removePrefix("theatron-").removeSuffix("-$targetName.jar") }.sorted() == inventory) {
            "MODULES inventory does not match target jars"
        }
        val recorded = modulesDirectory.resolve("SHA256SUMS").readLines().filter(String::isNotBlank).associate { line ->
            val (hash, name) = line.trim().split(Regex("\\s+"), limit = 2)
            name to hash
        }
        check(jars.all { recorded[it.name] == sha256(it) }) { "Module SHA256SUMS disagrees with target bytes" }
        val kernelRecorded = libs.resolve("SHA256SUMS").readText().trim().split(Regex("\\s+"))
        check(kernelRecorded.size == 2 && kernelRecorded[0] == sha256(kernel) && kernelRecorded[1] == kernel.name) {
            "Kernel SHA256SUMS disagrees with target bytes"
        }
        val extensionsDirectory = libs.resolve("extensions")
        val extensionInventory = extensionsDirectory.resolve("EXTENSIONS").readLines().filter(String::isNotBlank)
        check(extensionInventory == releaseExtensionProjects.map { it.name }) { "EXTENSIONS inventory does not match the release packages" }
        extensionInventory.forEach { name ->
            val packageDirectory = extensionsDirectory.resolve(name)
            val jars = packageDirectory.listFiles()?.filter { it.extension == "jar" } ?: emptyList()
            check(jars.size == 1) { "Extension $name must export exactly one jar" }
            @Suppress("UNCHECKED_CAST")
            val release = JsonSlurper().parse(packageDirectory.resolve("extension-release.json")) as Map<String, Any>
            check(release["target"] == targetName && release["artifactSha256"] == sha256(jars.single())) {
                "Extension $name release envelope disagrees with its target jar"
            }
            check(packageDirectory.resolve("extension-catalog.json").isFile) { "Extension $name has no catalog entry" }
        }
        @Suppress("UNCHECKED_CAST")
        val manifest = JsonSlurper().parse(libs.resolve("target-manifest.json")) as Map<String, Any>
        check(manifest["target"] == targetName && manifest["minecraftVersion"] == minecraftVersion &&
            (manifest["requiredJavaVersion"] as Number).toInt() == javaReleaseVersion &&
            manifest["paperApiCoordinate"] == paperApiCoordinate) {
            "Target manifest disagrees with selected build inputs"
        }
    }
}

tasks.named("check") {
    dependsOn(checkTargetArtifacts)
}

/**
 * Installs the built distribution into a Paper server without flattening external modules into
 * Paper's plugin directory. The kernel is the only Paper plugin; jars with `theatron-module.yml`
 * belong under `plugins/Theatron/modules/` and are loaded by the kernel after Paper starts.
 *
 * Usage: ./gradlew installPluginDistribution -PtheatronServerDir=/absolute/path/to/server
 */
val installPluginDistribution by tasks.registering {
    group = "distribution"
    description = "Install the Theatron kernel and modules into a Paper server with the required directory layout."
    dependsOn(assemblePluginDistribution)

    doLast {
        val serverDir = providers.gradleProperty("theatronServerDir").orNull
            ?.let(::file)
            ?: throw GradleException("Missing -PtheatronServerDir=/absolute/path/to/Paper-server")
        val pluginsDir = serverDir.resolve("plugins")
        val moduleDir = pluginsDir.resolve("Theatron/modules")
        val distribution = layout.buildDirectory.dir("libs").get().asFile
        val kernel = distribution.resolve("theatron-plugin-$targetName.jar")
        val modules = distribution.resolve("modules")

        if (!kernel.isFile || !modules.isDirectory) {
            throw GradleException("Theatron distribution is incomplete; expected ${kernel.path} and ${modules.path}")
        }

        pluginsDir.mkdirs()
        moduleDir.mkdirs()

        // Repair the exact bad layout Paper reports: module jars in plugins/ have no Paper
        // manifest by design, so move them before the next boot. Refuse collisions rather than
        // overwriting a module whose provenance we cannot establish.
        pluginsDir.listFiles()?.filter { it.isFile && it.extension == "jar" }?.forEach { candidate ->
            val isModule = try {
                ZipFile(candidate).use { it.getEntry("theatron-module.yml") != null }
            } catch (_: java.io.IOException) {
                false
            }
            if (!isModule) return@forEach
            val destination = moduleDir.resolve(candidate.name)
            if (destination.exists()) {
                throw GradleException("Refusing to overwrite existing Theatron module ${destination.path}; remove or reconcile ${candidate.path} first")
            }
            if (!candidate.renameTo(destination)) {
                throw GradleException("Unable to move ${candidate.path} to ${destination.path}")
            }
            logger.lifecycle("Moved Theatron module ${candidate.name} to ${destination.path}")
        }

        kernel.copyTo(pluginsDir.resolve(kernel.name), overwrite = true)
        modules.listFiles()?.filter { it.isFile && it.extension == "jar" }?.forEach { module ->
            module.copyTo(moduleDir.resolve(module.name), overwrite = true)
        }
        logger.lifecycle("Installed Theatron kernel in ${pluginsDir.path} and modules in ${moduleDir.path}")
    }
}

// A normal build must produce the distributable layout; users should not need to know a
// repository-specific export task after running `./gradlew build`.
tasks.named("build") {
    dependsOn(writeTargetManifest)
}

/*
 * The extension SDK as Maven artifacts. Everything an extension compiles against is provided by the
 * host at runtime, so the POMs carry no dependencies; the extension plugin declares them. The jars
 * are compiled for the lowest Java release among the targets so one artifact serves every target.
 */
val sdkJavaRelease = targetDefinitions.minOf { (it["javaRelease"] as Number).toInt() }
fun requireSdkPublishingLane() {
    if (javaReleaseVersion != sdkJavaRelease) throw GradleException(
        "Publish the extension SDK from a Java $sdkJavaRelease target (for example -Ptarget=paper-1.21.4); $targetName compiles for Java $javaReleaseVersion"
    )
}

gradle.taskGraph.whenReady {
    if (hasTask(":publishSdkToStaging") || hasTask(":publishSdkToMavenLocal")) {
        requireSdkPublishingLane()
    }
}
configure(sdkProjects.map { project(":$it") }) {
    apply(from = sdkRoot.resolve("gradle/sdk-publication.gradle.kts"))
    extensions.configure<JavaPluginExtension> {
        withSourcesJar()
        withJavadocJar()
    }
    val summary = mapOf(
        "extension-standard" to "Theatron extension standard: manifest grammar and conformance validation.",
        "extension-sdk" to "Theatron extension SDK: blueprint, descriptor builder and runtime contracts.",
        "extension-tooling" to "Theatron extension tooling: the build-time descriptor compiler.",
        "extension-contracts" to "Theatron extension contracts: the module contracts extensions call and their value types.",
    ).getValue(name)
    extensions.configure<PublishingExtension> {
        publications.create<MavenPublication>("maven") {
            from(components["java"])
            pom {
                name.set(project.name)
                description.set(summary)
            }
        }
    }
    tasks.withType<AbstractPublishToMaven>().configureEach {
        doFirst { requireSdkPublishingLane() }
    }
}

// Committed ABI dumps (`api/*.api`) for the published SDK; `updateKotlinAbi` refreshes them.
configure(sdkProjects.filterNot { it == "extension-contracts" }.map { project(":$it") }) {
    plugins.withId("org.jetbrains.kotlin.jvm") {
        extensions.configure<KotlinJvmProjectExtension> {
            @OptIn(ExperimentalAbiValidation::class)
            abiValidation()
        }
    }
}

val extensionPluginBuild = gradle.includedBuild("extension-gradle-plugin")
val publishSdkToStaging by tasks.registering {
    group = "publishing"
    description = "Publish the extension SDK artifacts and the extension Gradle plugin to build/staging-repo."
    dependsOn(sdkProjects.map { ":$it:publishMavenPublicationToStagingRepository" })
    dependsOn(extensionPluginBuild.task(":publishAllPublicationsToStagingRepository"))
}
val publishSdkToMavenLocal by tasks.registering {
    group = "publishing"
    description = "Publish the extension SDK artifacts and the extension Gradle plugin to the local Maven repository."
    dependsOn(sdkProjects.map { ":$it:publishMavenPublicationToMavenLocal" })
    dependsOn(extensionPluginBuild.task(":publishToMavenLocal"))
}
tasks.named("check") { dependsOn(extensionPluginBuild.task(":check")) }

apply(from = "gradle/extension-artifacts.gradle.kts")
