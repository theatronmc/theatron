package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.*
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.nio.file.Files
import java.nio.file.Path

/** The API's editor compilation fixtures describe the actual distributed entries on both targets. */
class EditorActionContractsTest {
    @Test fun editorManifestsMatchVerifiedPackages() {
        val fixtures = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"), "editor-action-manifests.json"))).asJsonArray
        for (name in listOf("logic", "player", "story", "text", "quest", "world", "gesture", "conversation")) {
            val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.${name}Release")))).asJsonObject
            val artifact = ArtifactVerifier.verify(ArtifactRequest(Path.of(System.getProperty("theatron.${name}Jar")), release),
                HostPlatform(System.getProperty("theatron.target"), System.getProperty("theatron.javaRelease").toInt()))
            val fixture = fixtures.single { it.asJsonObject["id"].asString == "theatron:$name" }.asJsonObject
            assertEquals(fixture["version"], artifact.manifest()["version"])
            assertEquals(fixture["entries"], artifact.manifest()["entries"])
        }
    }
}
