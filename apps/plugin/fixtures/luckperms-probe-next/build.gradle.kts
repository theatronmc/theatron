plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

// The LuckPerms probe's code declaring 6.. instead: what an extension for a newer LuckPerms looks like on a server that
// still runs 5.x, which the rehearsal expects to be blocked as `provider_incompatible`.
theatron {
    namespace = "acme"
    extension {
        name = "LuckPerms probe for LuckPerms 6"
        description = "Reads the LuckPerms API when it initializes."
        blueprint = "acme.probe.LuckPermsProbeBlueprint"
        artifactName = "luckperms-probe-next"
        paper {
            dependency("LuckPerms", "6..")
        }
    }
}

dependencies { compileOnly("net.luckperms:api:${rootProject.extra["luckPermsApiVersion"]}") }
kotlin.sourceSets.named("main") { kotlin.srcDir("../luckperms-probe/src/main/kotlin") }
