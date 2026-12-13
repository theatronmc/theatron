package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.host.lifecycle.BlockedExtension
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator
import com.apeyron.theatron.plugin.extensions.ExtensionCoordinator.InstallationSnapshot
import com.apeyron.theatron.plugin.extensions.local.LocalExtensionLimits
import com.google.gson.JsonArray
import com.google.gson.JsonObject

/** The installation state (and reason) for code that loads only at the next server restart. */
internal const val RESTART_REQUIRED = "restart_required"

private const val MAX_PROVIDER_ISSUES = 32
private const val MAX_SKIPPED_GRAPHS = 32
private const val MAX_REPORTED_STATES = LocalExtensionLimits.REPORTED_STATES

/** Blocks that come from the server's other plugins: the extension waits for them, the installation itself is fine. */
private val ENVIRONMENTAL = setOf(BlockedExtension.Reason.PROVIDER_MISSING.wireName, BlockedExtension.Reason.PROVIDER_INCOMPATIBLE.wireName)

internal data class InstallationProgress(val desired: DesiredInstallation, val state: String, val reason: String)

/** Produces evidence from the actual host. A workflow flag cannot manufacture readiness. */
internal object InstallationObservations {
    fun semantic(sessionId: String, progress: InstallationProgress, host: InstallationSnapshot): JsonObject {
        val desired = progress.desired
        val modules = host.contracts().filter { actual -> desired.modules.any { it.id == actual.id } }.sortedBy { it.id }
        val artifacts = if (host.active()) host.artifacts() else emptyList()
        val blocked = host.blocked()
        val exact = artifacts.size == desired.releases.size && desired.releases.all { pin -> artifacts.any {
            it.id() == pin.extensionId && it.version() == pin.version && it.artifactSha256() == pin.artifactSha256 && it.manifestSha256() == pin.manifestSha256
        } }
        val contracts = desired.modules.all { pin -> modules.any { it.id == pin.id && it.version == pin.version } }
        var state = progress.state
        var reason = progress.reason
        if (state == "ready" && (!host.active() || !exact || !contracts)) {
            state = "blocked"; reason = if (!contracts) "missing_module" else "activation_failed"
        }
        // A provider the server lacks blocks only its extensions; code that failed to start is a failure of the installation itself.
        if (state == "ready" && blocked.any { it.reason() !in ENVIRONMENTAL }) {
            state = "blocked"
            reason = BlockedExtension.Reason.entries.map { it.wireName }.first { candidate -> candidate !in ENVIRONMENTAL && blocked.any { it.reason() == candidate } }
        }
        if (host.restartRequired() && state != "blocked") { state = RESTART_REQUIRED; reason = RESTART_REQUIRED }
        val explains = state == "blocked" || state == "ready"
        val issues = if (!explains) emptyList() else blocked.flatMap { extension ->
            val pin = desired.releases.firstOrNull { it.extensionId == extension.id() && it.artifactSha256 == extension.artifactSha256() }
            if (pin == null) emptyList() else extension.issues().map { pin.releaseId to it }
        }.take(MAX_PROVIDER_ISSUES)
        return JsonObject().apply {
            addProperty("protocol", 1); addProperty("sessionId", sessionId)
            addProperty("generation", desired.generation); addProperty("lockDigest", desired.lockDigest)
            addProperty("state", state); addProperty("reason", reason)
            add("loaded", JsonArray().apply {
                desired.releases.forEach { pin -> if (artifacts.any { it.id() == pin.extensionId && it.artifactSha256() == pin.artifactSha256
                    && it.manifestSha256() == pin.manifestSha256 }) add(JsonObject().apply {
                    addProperty("releaseId", pin.releaseId); addProperty("artifactSha256", pin.artifactSha256); addProperty("manifestSha256", pin.manifestSha256)
                }) }
            })
            add("modules", JsonArray().apply { modules.forEach { pin -> add(JsonObject().apply {
                addProperty("id", pin.id); addProperty("version", pin.version)
            }) } })
            // Absent unless something is blocked by its providers, so other reports keep their digest.
            if (issues.isNotEmpty()) add("providerIssues", JsonArray().apply { issues.forEach { (releaseId, issue) -> add(JsonObject().apply {
                addProperty("releaseId", releaseId); addProperty("plugin", issue.plugin); addProperty("state", issue.state.wireName)
                issue.foundVersion?.let { addProperty("foundVersion", it) }; issue.required?.let { addProperty("required", it) }
            }) } })
            val skipped = if (explains) host.skippedGraphs().sorted().take(MAX_SKIPPED_GRAPHS) else emptyList()
            if (skipped.isNotEmpty()) add("skippedGraphs", JsonArray().apply { skipped.forEach(::add) })
            val states = extensionStates(host, artifacts)
            if (states.isNotEmpty()) add("extensions", JsonArray().apply { states.forEach(::add) })
        }
    }
}

/** Every extension the host loaded, first-party then local, and whether it runs. */
private fun extensionStates(host: InstallationSnapshot, firstParty: List<ExtensionCoordinator.ArtifactEvidence>): List<JsonObject> {
    fun state(id: String, origin: String, blocked: ExtensionCoordinator.BlockedEvidence?) = JsonObject().apply {
        addProperty("id", id); addProperty("origin", origin)
        addProperty("state", if (blocked == null) "active" else "blocked")
        blocked?.let { addProperty("reason", it.reason()) }
    }
    val first = firstParty.map { artifact -> state(artifact.id(), "first-party", host.blocked().firstOrNull { it.id() == artifact.id() }) }
    val local = host.local().loaded().map { state(it.artifact().id, "local", it.blocked()) }
    return (first + local).take(MAX_REPORTED_STATES)
}

/** One reporting worker owns this sequence domain. Retries never mutate an uncertain body. */
internal class InstallationReportSequence {
    private var sequence = 0
    private var pending: JsonObject? = null
    private var semanticDigest: String? = null

    fun send(semantic: JsonObject, transmit: (JsonObject) -> Unit) {
        require(!semantic.has("sequence"))
        val digest = CanonicalJson.digest(semantic)
        if (pending == null || semanticDigest != digest) {
            check(sequence < Int.MAX_VALUE) { "Observation sequence exhausted" }
            pending = semantic.deepCopy().apply { addProperty("sequence", ++sequence) }
            semanticDigest = digest
        }
        transmit(pending!!.deepCopy())
        pending = null
    }
}
