plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Player"
        description = "Player join events, messages, commands, items and teleports."
        blueprint = "com.apeyron.theatron.extensions.player.PlayerBlueprint"
        artifactName = "theatron-player"
    }
}
