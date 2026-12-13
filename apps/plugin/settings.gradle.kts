pluginManagement {
    val sdkPlugin = file("../extension-sdk/apps/plugin/extension-gradle-plugin")
    require(sdkPlugin.resolve("settings.gradle.kts").isFile) {
        "Missing public SDK checkout. Run git submodule update --init --recursive from the monorepo."
    }
    includeBuild(sdkPlugin)
    plugins {
        id("org.jetbrains.kotlin.jvm") version providers.gradleProperty("theatronKotlinVersion").get()
    }
}

plugins {
    // Lets Gradle auto-provision the JDK 25 toolchain Paper 26.2 requires,
    // so a machine with only JDK 21 installed can still build this.
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}

rootProject.name = "theatron-plugin"

/*
 * The kernel + modules split (ADR-0053, sprint 22).
 *
 * `:module-api` is the SPI both halves compile against — the module lifecycle, the
 * `ModuleContext`, and the capability PORTS (`npc`, `map`, `economy`). It is bundled into the
 * kernel jar, so at runtime the kernel's classloader owns those types and every module loader
 * delegates to it: one identity for `NpcProvider` everywhere, which is the whole point.
 *
 * `:core` is the only Paper plugin. It imports no third-party plugin API; provider requirements and
 * provisioning are owned by their modules. The Paper descriptor may carry optional, non-classpath
 * ordering edges needed to disable dynamic provider modules before their backing plugins.
 *
 * Everything under `:modules:` produces a `theatron-<id>.jar` that the kernel loads from
 * `plugins/Theatron/modules/`. Adding one here makes it a separately built release artifact;
 * it must never be embedded in the main jar.
 */
include(
    ":module-api",
    ":extension-contracts",
    ":extension-standard",
    ":extension-sdk",
    ":extension-tooling",
    ":extension-host",
    ":extensions:example",
    ":extensions:logic",
    ":extensions:player",
    ":extensions:text",
    ":extensions:story",
    ":extensions:farming",
    ":extensions:combat",
    ":extensions:quest",
    ":extensions:item",
    ":extensions:blocks",
    ":extensions:world",
    ":extensions:npc",
    ":extensions:gesture",
    ":extensions:conversation",
    ":extensions:gameplay",
    ":extensions:regions",
    ":fixtures:extension-probe",
    ":fixtures:item-extension",
    ":fixtures:luckperms-probe",
    ":fixtures:luckperms-probe-next",
    ":core",
    ":modules:map",
    ":modules:npc",
    ":modules:economy",
    ":modules:regions",
    ":modules:world",
    ":modules:flow",
    ":modules:rules",
    ":modules:moderation",
    ":modules:presence",
    ":modules:canary",
    ":modules:content",
    ":modules:conversation",
    ":modules:permissions",
    ":modules:quest",
    ":modules:hud",
    ":modules:gesture",
    ":modules:diagnostics",
    ":modules:bedrock",
    ":modules:ui",
)

listOf("extension-standard", "extension-sdk", "extension-tooling", "extension-contracts").forEach {
    project(":$it").projectDir = file("../extension-sdk/apps/plugin/$it")
}
