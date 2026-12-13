package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.extensions.standard.PublicationWire
import com.google.gson.JsonObject
import java.time.Instant

internal data class ReleasePin(val releaseId: String, val extensionId: String, val version: String,
    val manifestSha256: String, val artifactSha256: String)
internal data class ModulePin(val id: String, val version: String)
internal data class DesiredInstallation(val generation: Int, val lockDigest: String, val target: String,
    val roots: List<String>, val releases: List<ReleasePin>, val modules: List<ModulePin>)
internal data class DesiredResponse(val desired: DesiredInstallation?, val blockedReason: String?)

/** Cloud lock structure only; dependency semantics and executable admission remain host-owned. */
internal object InstallationProtocol {
    private val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    private val hash = Regex("[a-f0-9]{64}")
    fun session(value: String): String = value.also { require(uuid.matches(it)) { "Invalid session identity" } }
    private fun JsonObject.checked(name: String, grammar: Regex): String = text(name).also { require(grammar.matches(it)) }

    fun desired(input: JsonObject): DesiredResponse {
        input.fields("desired", "blockedReason")
        val blocked = if (input["blockedReason"].isJsonNull) null else input.text("blockedReason")
        require(blocked == null || blocked in setOf("target_mismatch", "release_unavailable"))
        if (input["desired"].isJsonNull) {
            require(blocked == null)
            return DesiredResponse(null, null)
        }
        val desired = input["desired"].asJsonObject
        desired.fields("generation", "lockDigest", "lock", "requestedAt")
        val generation = desired.integer("generation")
        val digest = desired.checked("lockDigest", hash)
        Instant.parse(desired.text("requestedAt"))
        val lock = PublicationWire.read(desired["lock"], PublicationWire.Kind.DEPENDENCY_LOCK)
        require(CanonicalJson.digest(lock) == digest) { "Desired lock digest mismatch" }
        val target = lock.text("target")
        val roots = lock["roots"].asJsonArray.map { it.asString }
        val releases = releases(lock)
        val modules = lock["modules"].asJsonArray.map { value ->
            val row = value.asJsonObject
            ModulePin(row.text("id"), row.text("version"))
        }
        return DesiredResponse(DesiredInstallation(generation, digest, target, roots, releases, modules), blocked)
    }

    fun grant(input: JsonObject, desired: DesiredInstallation, pin: ReleasePin): ArtifactGrant {
        require(pin in desired.releases)
        input.fields("url", "expiresInSeconds", "size", "release")
        input.integer("expiresInSeconds", 1, 60)
        val size = input.integer("size", 1, 32 * 1024 * 1024)
        return ArtifactGrant(input.text("url"), size, release(input["release"].asJsonObject, desired.target, pin))
    }

    /** Pins of a dependency lock, as the cloud froze them. */
    fun releases(lock: JsonObject): List<ReleasePin> = lock["releases"].asJsonArray.map { value ->
        val row = value.asJsonObject
        ReleasePin(row.text("releaseId"), row.text("extensionId"), row.text("version"),
            row.text("manifestSha256"), row.text("artifactSha256"))
    }

    /** Binds a standard-v1 release envelope to its lock pin; the host still verifies the bytes. */
    fun release(release: JsonObject, target: String, pin: ReleasePin): JsonObject {
        release.fields("protocol", "extension", "target", "manifestSha256", "artifactSha256", "provenance")
        require(release.integer("protocol") == 1 && release.text("target") == target
            && release.text("artifactSha256") == pin.artifactSha256 && release.text("manifestSha256") == pin.manifestSha256)
        val identity = release["extension"].asJsonObject
        identity.fields("id", "version")
        require(identity.text("id") == pin.extensionId && identity.text("version") == pin.version) { "Artifact identity differs from lock" }
        // Full envelope/provenance and manifest semantics are checked by ArtifactVerifier before loading.
        return release.deepCopy()
    }
}
internal data class ArtifactGrant(val url: String, val size: Int, val release: JsonObject)
