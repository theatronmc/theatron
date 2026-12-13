package com.apeyron.theatron.plugin.extensions.publication

import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.ArtifactEvidence
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.apeyron.theatron.plugin.runtime.ExtensionCodeMismatchException
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

/** The operator's reason when a publication's signed lock names code this process does not run. */
internal class CodeSetDifferenceTest {
    private val item = ArtifactEvidence("theatron:item", "2.14.0", "a".repeat(64), "b".repeat(64))
    private val gesture = ArtifactEvidence("theatron:gesture", "1.2.0", "c".repeat(64), "d".repeat(64))

    @Test fun theExactRunningSetIsNoDifference() {
        assertNull(ExtensionGraphMaterializer.codeSetDifference(lock(item, gesture), listOf(gesture, item)))
    }

    @Test fun eachKindOfDifferenceIsNamed() {
        val cases = mapOf(
            listOf(gesture) to "theatron:item 2.14.0 is not loaded",
            listOf(item.copy(version = "2.13.0"), gesture) to "theatron:item 2.13.0 runs, the publication needs 2.14.0",
            listOf(item.copy(artifactSha256 = "e".repeat(64)), gesture) to "theatron:item 2.14.0 runs another build",
            listOf(item.copy(manifestSha256 = "e".repeat(64)), gesture) to "theatron:item 2.14.0 runs another build",
            listOf(item, gesture, ArtifactEvidence("theatron:farming", "1.3.0", "f".repeat(64), "f".repeat(64)))
                to "theatron:farming 1.3.0 runs, the publication does not use it",
        )
        for ((running, expected) in cases) {
            val reason = ExtensionGraphMaterializer.codeSetDifference(lock(item, gesture), running)!!
            assertTrue(reason.contains(expected), reason)
        }
    }

    @Test fun aNewPublicationWaitsForARestartAndARestoredOneForANewPublication() {
        val mismatch = ExtensionCodeMismatchException("theatron:item 2.13.0 runs, the publication needs 2.14.0")
        assertEquals("The server still runs an older extension set than this publication needs "
            + "(theatron:item 2.13.0 runs, the publication needs 2.14.0). Restart the server to load the selected extensions, "
            + "then publish again.", mismatch.message)
        val restoring = mismatch.restoring()
        assertEquals("The published content was built for another extension set than the server now runs "
            + "(theatron:item 2.13.0 runs, the publication needs 2.14.0). Publish again to run it with the loaded extensions.",
            restoring.message)
        assertFalse(restoring.message!!.contains("Restart"), "A restart never resolves a restored mismatch")
    }

    @Test fun moreThanThreeDifferencesAreCounted() {
        val pins = (1..5).map { ArtifactEvidence("theatron:e$it", "1.0.0", "a".repeat(64), "b".repeat(64)) }
        val reason = ExtensionGraphMaterializer.codeSetDifference(lock(*pins.toTypedArray()), listOf())!!
        assertEquals(3, Regex("is not loaded").findAll(reason).count(), reason)
        assertTrue(reason.endsWith("; 2 more"), reason)
    }

    private fun ArtifactEvidence.copy(version: String = version(), artifactSha256: String = artifactSha256(),
        manifestSha256: String = manifestSha256()) = ArtifactEvidence(id(), version, artifactSha256, manifestSha256)

    private fun lock(vararg pins: ArtifactEvidence) = JsonObject().apply {
        add("releases", JsonArray().apply { pins.forEach { pin -> add(JsonObject().apply {
            addProperty("extensionId", pin.id()); addProperty("version", pin.version())
            addProperty("artifactSha256", pin.artifactSha256()); addProperty("manifestSha256", pin.manifestSha256())
        }) } })
    }
}
