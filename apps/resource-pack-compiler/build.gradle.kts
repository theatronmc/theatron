plugins {
    application
    java
}

group = "com.apeyron.theatron"
version = "1.0.0"

/**
 * GeyserMC PackConverter publishes snapshots only: the converter and its sibling artifact are pinned to one
 * timestamped publish, and `gradle/verification-metadata.xml` fails the build if any artifact's bytes change. The
 * sibling is declared at that publish instead of the `-SNAPSHOT` the converter names, which would follow new publishes.
 * Gradle 9.5's `--write-verification-metadata` fails on a timestamped snapshot, so on a pin bump the two
 * `org.geysermc.pack` entries are written by hand, from the artifacts checked against the repository's SHA-1 files.
 */
val packConverter = "3.5.1-20260831.183413-2"

repositories {
    exclusiveContent {
        forRepository { maven("https://repo.opencollab.dev/maven-snapshots") }
        filter { includeGroup("org.geysermc.pack") }
    }
    exclusiveContent {
        forRepository { maven("https://repo.opencollab.dev/main") }
        filter { includeGroup("com.nukkitx.fastutil") }
    }
    // PackConverter's resource-pack parser, creative, is the Nexo fork, published only there.
    exclusiveContent {
        forRepository { maven("https://repo.nexomc.com/releases") }
        filter { includeGroup("team.unnamed") }
    }
    mavenCentral()
}

dependencies {
    implementation("com.google.code.gson:gson:2.13.2")
    implementation("org.geysermc.pack:converter:$packConverter") {
        exclude(group = "org.geysermc.pack", module = "pack-schema-api")
    }
    implementation("org.geysermc.pack:pack-schema-api:$packConverter")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

java { toolchain.languageVersion = JavaLanguageVersion.of(21) }

application { mainClass = "com.apeyron.theatron.packcompiler.CompilerMain" }

tasks.test {
    useJUnitPlatform()
    // Shared goldens: shared-types' item-presentation tests read the same files, so the engine's
    // upload validation and this compiler accept exactly the same models.
    inputs.dir("../../packages/shared-types/fixtures/item-presentation")
    // The Bedrock Coverage rule constants, pinned by BedrockPackTest.
    inputs.dir("../../packages/shared-types/fixtures/bedrock-coverage")
    // Each lane's Minecraft version, whose vanilla pack the Bedrock conversion reads.
    inputs.file("../plugin/targets.json")
}

tasks.withType<Jar>().configureEach {
    isPreserveFileTimestamps = false
    isReproducibleFileOrder = true
}
