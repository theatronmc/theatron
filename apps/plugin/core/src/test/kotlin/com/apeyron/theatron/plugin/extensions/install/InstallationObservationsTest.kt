package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.host.ContractVersion
import com.apeyron.theatron.extensions.host.ProviderIssue
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.BlockedEvidence
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.ArtifactEvidence
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.InstallationSnapshot
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.LocalEvidence
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.LocalSnapshot
import com.google.gson.JsonObject
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.io.IOException

internal class InstallationObservationsTest {
    private val desired = InstallationProtocol.desired(InstallationProtocolTest.fixture()).desired!!
    private val progress = InstallationProgress(desired, "ready", "none")
    private val pin = desired.releases.single()
    private val evidence = ArtifactEvidence(pin.extensionId, pin.version, pin.artifactSha256, pin.manifestSha256)
    private fun snapshot(active: Boolean = true, contracts: Set<ContractVersion> = setOf(ContractVersion("theatron:flow", "1.0.0")),
        restart: Boolean = false, artifacts: List<ArtifactEvidence> = listOf(evidence), local: LocalSnapshot = LocalSnapshot(emptyList(), emptyList())) =
        InstallationSnapshot(artifacts, contracts, active, restart, 42, emptyList(), emptySet(), emptyMap(), local)
    private fun body(host: InstallationSnapshot) = InstallationObservations.semantic(InstallationProtocolTest.SESSION, progress, host)

    @Test fun readinessRequiresLiveExactEvidenceAndNeverComesFromTheWorkflowFlagAlone() {
        assertEquals("ready", body(snapshot())["state"].asString)
        assertEquals("blocked", body(snapshot(active = false))["state"].asString)
        assertEquals("missing_module", body(snapshot(contracts = emptySet()))["reason"].asString)
        assertEquals("blocked", body(snapshot(artifacts = listOf(ArtifactEvidence(pin.extensionId, pin.version, "0".repeat(64), pin.manifestSha256))))["state"].asString)
        assertEquals("restart_required", body(snapshot(restart = true))["state"].asString)
        assertEquals(0, body(snapshot(active = false)).getAsJsonArray("loaded").size())
    }
    @Test fun uncertainAcknowledgementRetriesIdenticalBytesAndSuccessfulHealthRenewalAdvancesSequence() {
        val sequence = InstallationReportSequence()
        val attempts = mutableListOf<JsonObject>()
        val report = body(snapshot())
        assertThrows(IOException::class.java) { sequence.send(report) { attempts.add(it); throw IOException("uncertain response") } }
        sequence.send(report) { attempts.add(it) }
        sequence.send(report) { attempts.add(it) }
        assertEquals(CanonicalJson.encode(attempts[0]), CanonicalJson.encode(attempts[1]))
        assertEquals(1, attempts[1]["sequence"].asInt)
        assertEquals(2, attempts[2]["sequence"].asInt)
    }
    @Test fun changedHostHealthSupersedesAnUncertainReadyReport() {
        val sequence = InstallationReportSequence()
        assertThrows(IOException::class.java) { sequence.send(body(snapshot())) { throw IOException("uncertain response") } }
        var sent: JsonObject? = null
        sequence.send(body(snapshot(contracts = emptySet()))) { sent = it }
        assertEquals(2, sent!!["sequence"].asInt)
        assertEquals("blocked", sent["state"].asString)
        assertEquals("missing_module", sent["reason"].asString)
    }
    @Test fun aMissingProviderBlocksOnlyItsExtensionWhileFailedCodeBlocksTheInstallation() {
        val missing = ProviderIssue(pin.extensionId, "LuckPerms", ProviderIssue.State.MISSING, null, "5.4..<6")
        val incompatible = ProviderIssue(pin.extensionId, "Vault", ProviderIssue.State.INCOMPATIBLE, "1.6.0", "1.7..")
        fun blocked(reason: String, vararg issues: ProviderIssue) = body(InstallationSnapshot(listOf(evidence),
            setOf(ContractVersion("theatron:flow", "1.0.0")), true, false, 42, listOf(BlockedEvidence(pin.extensionId, pin.artifactSha256, reason, issues.toList())), setOf("direct:greeting/b", "direct:greeting/a"),
            emptyMap(), LocalSnapshot(emptyList(), emptyList())))
        val report = blocked("provider_missing", missing, incompatible)
        assertEquals("ready", report["state"].asString)
        assertEquals("none", report["reason"].asString)
        assertEquals(1, report.getAsJsonArray("loaded").size())
        assertEquals(com.google.gson.JsonParser.parseString("""[
            {"releaseId":"${pin.releaseId}","plugin":"LuckPerms","state":"missing","required":"5.4..<6"},
            {"releaseId":"${pin.releaseId}","plugin":"Vault","state":"incompatible","foundVersion":"1.6.0","required":"1.7.."}]"""),
            report["providerIssues"])
        assertEquals(com.google.gson.JsonParser.parseString("""["direct:greeting/a","direct:greeting/b"]"""), report["skippedGraphs"])
        assertEquals("ready", blocked("provider_incompatible", incompatible)["state"].asString)
        val failed = blocked("activation_failed")
        assertEquals("blocked", failed["state"].asString)
        assertEquals("activation_failed", failed["reason"].asString)
        assertFalse(failed.has("providerIssues"))
        assertFalse(body(snapshot()).has("providerIssues"))
    }

    private fun exampleArtifact() = com.apeyron.theatron.extensions.host.ArtifactVerifier.verifyLocal(
        com.apeyron.theatron.plugin.extensions.local.LocalJars.example,
        com.apeyron.theatron.extensions.host.HostPlatform(com.apeyron.theatron.plugin.BuildIdentity.target(), com.apeyron.theatron.plugin.BuildIdentity.javaRelease()))

    @Test fun everyLoadedExtensionIsReportedWithItsOriginAndWhetherItRuns() {
        assertFalse(body(snapshot(active = false)).has("extensions"))
        val first = body(snapshot())["extensions"].asJsonArray
        assertEquals(com.google.gson.JsonParser.parseString("""[{"id":"${pin.extensionId}","origin":"first-party","state":"active"}]"""), first)
        val artifact = exampleArtifact()
        val running = LocalEvidence("a.jar", artifact, null)
        val blocked = LocalEvidence("b.jar", artifact, BlockedEvidence("dev:b", "0".repeat(64), "provider_missing", emptyList()))
        val states = body(snapshot(local = LocalSnapshot(listOf(running, blocked), emptyList())))["extensions"].asJsonArray
        assertEquals(3, states.size())
        assertEquals(com.google.gson.JsonParser.parseString("""{"id":"${artifact.id}","origin":"local","state":"active"}"""), states[1])
        assertEquals("blocked", states[2].asJsonObject["state"].asString)
        assertEquals("provider_missing", states[2].asJsonObject["reason"].asString)
        val crowd = LocalSnapshot(List(200) { LocalEvidence("j$it.jar", artifact, null) }, emptyList())
        assertEquals(128, body(snapshot(local = crowd))["extensions"].asJsonArray.size())
    }
}
