plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "example"
    extension {
        name = "Item test probe"
        description = "Internal fixture for Item extension lifecycle verification."
        blueprint = "example.items.ItemProbeBlueprint"
        artifactName = "item-extension-probe"
        paper {
            dependency("ProbeProvider", "1.0..<2")
            dependency("ProbeAnyVersion")
        }
    }
}
