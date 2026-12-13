package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.extensions.standard.ExtensionStandard
import com.google.gson.JsonObject
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets.UTF_8
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.security.MessageDigest

/** No class loading, class initialization, blueprint invocation, or path-based reuse here. */
object ArtifactVerifier {
    const val MAX_ARTIFACT_BYTES = 32 * 1024 * 1024

    @JvmStatic fun verify(request: ArtifactRequest, platform: HostPlatform): VerifiedArtifact {
        try {
            val release = request.admittedRelease.deepCopy()
            val bytes = read(request.path)
            val digest = sha256(bytes)
            admission(release.get("artifactSha256")?.asString == digest, "artifact.digest") { "Artifact differs from admitted release" }
            val (entries, manifest) = open(bytes, platform)
            val binding = ExtensionStandard.validateRelease(release, manifest)
            admission(binding.isEmpty(), "release.invalid") { binding.joinToString("; ") }
            admission(release["target"].asString == platform.target, "target.unsupported") { "Release is not for ${platform.target}" }
            return artifact(manifest, entries, digest, release["manifestSha256"].asString, platform)
        } catch (failure: AdmissionException) { throw failure }
        catch (failure: Exception) { throw AdmissionException("artifact.invalid", "Cannot verify extension artifact", failure) }
    }

    /**
     * A jar from the server's local folder: the same archive, runtime descriptor, manifest and target
     * checks, with digests computed here because no release envelope vouches for them.
     */
    @JvmStatic fun verifyLocal(path: Path, platform: HostPlatform): VerifiedArtifact {
        try {
            val bytes = read(path)
            val (entries, manifest) = open(bytes, platform)
            admission(manifest.getAsJsonArray("targets").any { it.asString == platform.target }, "target.unsupported") {
                "Extension does not declare ${platform.target}"
            }
            return artifact(manifest, entries, sha256(bytes), CanonicalJson.digest(manifest), platform)
        } catch (failure: AdmissionException) { throw failure }
        catch (failure: Exception) { throw AdmissionException("artifact.invalid", "Cannot verify extension artifact", failure) }
    }

    private fun read(path: Path): ByteArray {
        val bytes = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS).use { it.readNBytes(MAX_ARTIFACT_BYTES + 1) }
        admission(bytes.size <= MAX_ARTIFACT_BYTES, "artifact.limit") { "Artifact exceeds byte budget" }
        return bytes
    }

    private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun open(bytes: ByteArray, platform: HostPlatform): Pair<Map<String, ByteArray>, JsonObject> {
        val entries = ArtifactArchive.read(bytes, platform.javaRelease)
        val manifestBytes = entries["extension.json"]
            ?: throw AdmissionException("manifest.missing", "JAR has no extension.json")
        val decoder = UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        val parsed = try { CanonicalJson.parseCanonical(decoder.decode(ByteBuffer.wrap(manifestBytes)).toString()) }
            catch (failure: Exception) { throw AdmissionException("manifest.canonical", "Manifest is not canonical UTF-8 JSON", failure) }
        val errors = ExtensionStandard.validateManifest(parsed)
        admission(errors.isEmpty(), "manifest.invalid") { errors.joinToString("; ") }
        return entries to parsed.asJsonObject
    }

    private fun artifact(manifest: JsonObject, entries: Map<String, ByteArray>, digest: String, manifestSha256: String,
        platform: HostPlatform): VerifiedArtifact {
        fun versions(section: String) = manifest.getAsJsonArray(section).map {
            ContractVersion(it.asJsonObject["id"].asString, it.asJsonObject["version"].asString)
        }
        return VerifiedArtifact(
            manifest["id"].asString, manifest["version"].asString, RuntimeDescriptor.entrypoint(entries), digest,
            manifestSha256, manifest, entries, versions("dependencies"),
            versions("modules"), manifest.getAsJsonArray("entries").map { it.asJsonObject["id"].asString }.toSet(), platform,
            manifest.getAsJsonArray("providers")?.map {
                ProviderRequirement(it.asJsonObject["plugin"].asString, it.asJsonObject["versions"]?.asString)
            }.orEmpty(),
        )
    }
}
