plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

// Real-Paper fixture for the provider rehearsal (`bun run plugin:paper:extension-providers`): an outside-style
// extension that declares LuckPerms 5.4..<6 and calls its API when it initializes. Never released.
theatron {
    namespace = "acme"
    extension {
        name = "LuckPerms probe"
        description = "Reads the LuckPerms API when it initializes."
        blueprint = "acme.probe.LuckPermsProbeBlueprint"
        artifactName = "luckperms-probe"
        paper {
            dependency("LuckPerms", "5.4..<6")
        }
    }
}

dependencies { compileOnly("net.luckperms:api:${rootProject.extra["luckPermsApiVersion"]}") }
