package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.StandardOpenOption.READ
import java.nio.file.StandardOpenOption.WRITE
import java.time.Instant

/** The code set the Engine last admitted here, with the release envelopes the host needs to verify it again. */
internal data class AdmittedInstallation(
    val installationId: String,
    val target: String,
    val generation: Int,
    val lockDigest: String,
    val admittedAt: Instant,
    val releases: List<AdmittedRelease>,
    val refusedAt: Instant? = null,
    /** The Engine's newer selection (its lock digest) that replaced this code; the next cold start waits for it. */
    val supersededBy: String? = null,
) {
    fun sameCode(target: String, pins: Collection<ReleasePin>) =
        this.target == target && pins.size == releases.size && pins.toSet() == releases.map { it.pin }.toSet()
}

internal data class AdmittedRelease(val pin: ReleasePin, val release: JsonObject)

/**
 * One file beside the protected snapshot; identity cleanup deletes it with the rest of that workspace.
 * It is unsigned and authorizes nothing: every pin it names must still equal the deployment's signed lock.
 */
internal class AdmittedInstallationStore(private val file: Path) {
    @Synchronized fun read(): AdmittedInstallation? {
        if (!Files.exists(file, NOFOLLOW_LINKS)) return null
        require(Files.isRegularFile(file, NOFOLLOW_LINKS) && Files.size(file) <= CanonicalJson.MAX_BYTES) { "Invalid local admission record" }
        val input = InstallationJson.parse(Files.readAllBytes(file))
        // Exact fields and schema: a record written by another version is refused, never half-read.
        require(input.keySet() - OPTIONAL == FIELDS) { "Unexpected local admission fields" }
        require(input.integer("schema") == SCHEMA) { "Unsupported local admission schema" }
        val target = input.text("target")
        val releases = input.records("releases").map { row ->
            row.fields("releaseId", "extensionId", "version", "manifestSha256", "artifactSha256", "release")
            val pin = ReleasePin(row.text("releaseId"), row.text("extensionId"), row.text("version"),
                row.text("manifestSha256"), row.text("artifactSha256"))
            // Cache file names derive from this digest, so its grammar is checked before any path is built.
            require(HASH.matches(pin.artifactSha256) && HASH.matches(pin.manifestSha256)) { "Invalid admitted digest" }
            // Binds the envelope to its pin (id, version, both digests, target); the host verifies the bytes later.
            AdmittedRelease(pin, InstallationProtocol.release(row["release"].asJsonObject, target, pin))
        }
        require(releases.map { it.pin.artifactSha256 }.distinct().size == releases.size) { "Duplicate admitted artifact" }
        val digest = input.text("lockDigest")
        require(HASH.matches(digest)) { "Invalid admitted lock digest" }
        val supersededBy = if (input.has("supersededBy")) input.text("supersededBy") else null
        require(supersededBy == null || HASH.matches(supersededBy)) { "Invalid superseding lock digest" }
        return AdmittedInstallation(input.text("installationId"), target, input.integer("generation"), digest,
            Instant.parse(input.text("admittedAt")), releases,
            if (input.has("refusedAt")) Instant.parse(input.text("refusedAt")) else null, supersededBy)
    }

    /** Replaces the record atomically; a crash leaves the previous record, which the signed lock still bounds. */
    @Synchronized fun write(value: AdmittedInstallation) {
        Files.createDirectories(file.parent)
        val part = Files.createTempFile(file.parent, ".extension-admission-", ".part")
        try {
            FileChannel.open(part, WRITE).use { channel ->
                val bytes = ByteBuffer.wrap(CanonicalJson.encode(encode(value)).toByteArray(Charsets.UTF_8))
                while (bytes.hasRemaining()) channel.write(bytes)
                channel.force(true)
            }
            Files.move(part, file, ATOMIC_MOVE, REPLACE_EXISTING)
            syncDirectory()
        } finally { Files.deleteIfExists(part) }
    }

    /** Makes the rename durable where the platform allows opening a directory (not on Windows). */
    private fun syncDirectory() {
        try { FileChannel.open(file.parent, READ).use { it.force(true) } } catch (_: Exception) { /* Best effort. */ }
    }

    private fun encode(value: AdmittedInstallation) = JsonObject().apply {
        addProperty("schema", SCHEMA)
        addProperty("installationId", value.installationId)
        addProperty("target", value.target)
        addProperty("generation", value.generation)
        addProperty("lockDigest", value.lockDigest)
        addProperty("admittedAt", value.admittedAt.toString())
        value.refusedAt?.let { addProperty("refusedAt", it.toString()) }
        value.supersededBy?.let { addProperty("supersededBy", it) }
        add("releases", JsonArray().apply {
            value.releases.forEach { admitted -> add(JsonObject().apply {
                addProperty("releaseId", admitted.pin.releaseId)
                addProperty("extensionId", admitted.pin.extensionId)
                addProperty("version", admitted.pin.version)
                addProperty("manifestSha256", admitted.pin.manifestSha256)
                addProperty("artifactSha256", admitted.pin.artifactSha256)
                add("release", admitted.release.deepCopy())
            }) }
        })
    }

    private companion object {
        const val SCHEMA = 1
        val HASH = Regex("[a-f0-9]{64}")
        val OPTIONAL = setOf("refusedAt", "supersededBy")
        val FIELDS = setOf("schema", "installationId", "target", "generation", "lockDigest", "admittedAt", "releases")
    }
}
