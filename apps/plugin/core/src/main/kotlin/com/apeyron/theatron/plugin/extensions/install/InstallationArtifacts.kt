package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.host.ArtifactAdmission
import com.apeyron.theatron.extensions.host.ArtifactVerifier
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.sdk.host.ArtifactRequest
import com.apeyron.theatron.plugin.update.VerifiedDownload
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.time.Duration

/** One serial installer owns this cache. Files are inert until independent host admission succeeds. */
internal class InstallationArtifacts(private val root: Path, private val http: HttpClient, private val platform: HostPlatform) {
    init { require(http.followRedirects() == HttpClient.Redirect.NEVER) }

    fun acquire(api: InstallationHttp, desired: DesiredInstallation, retain: Set<String> = emptySet(), isCurrent: () -> Boolean): List<ArtifactRequest> {
        fun current() { check(isCurrent() && !Thread.currentThread().isInterrupted) { "Installation acquisition superseded" } }
        current()
        require(desired.target == platform.target) { "Installation target mismatch" }
        Files.createDirectories(root)
        require(Files.isDirectory(root, NOFOLLOW_LINKS)) { "Invalid extension cache directory" }
        val keep = desired.releases.map { "${it.artifactSha256}.jar" }.toSet() + retain
        // Keep the requested set plus the last admitted one (a cold start may repeat it), not an unbounded history.
        // Only this installer's exact cache names are eligible; unrelated files are never removed.
        Files.list(root).use { files -> files.filter {
            (it.fileName.toString().matches(Regex("[a-f0-9]{64}\\.jar")) && it.fileName.toString() !in keep)
                || it.fileName.toString().matches(Regex("\\.acquiring-[0-9]+\\.part"))
        }.forEach { current(); Files.delete(it) } }
        var expanded = 0L
        var compressed = 0L
        return desired.releases.map { pin ->
            current()
            val grant = api.grant(desired, pin) // Cache reuse still requires current cloud admission.
            current()
            compressed += grant.size
            require(compressed <= ArtifactAdmission.MAX_INSTALLATION_BYTES) { "Installation download byte budget" }
            val destination = root.resolve("${pin.artifactSha256}.jar")
            val existing = if (Files.isRegularFile(destination, NOFOLLOW_LINKS) && Files.size(destination) == grant.size.toLong()) {
                try { ArtifactVerifier.verify(ArtifactRequest(destination, grant.release), platform) }
                catch (_: Exception) { null }
            } else null
            val verified = existing ?: run {
                val part = Files.createTempFile(root, ".acquiring-", ".part")
                try {
                    // Deliberately construct a new storage request. Engine token/proof headers never leave the engine.
                    val request = HttpRequest.newBuilder(URI.create(grant.url)).timeout(Duration.ofMinutes(2)).GET().build()
                    check(VerifiedDownload.fetch(http, request, part, pin.artifactSha256,
                        ArtifactVerifier.MAX_ARTIFACT_BYTES.toLong(), grant.size.toLong()) { _, _ -> current() }) { "Artifact transfer rejected" }
                    current()
                    val artifact = ArtifactVerifier.verify(ArtifactRequest(part, grant.release), platform)
                    require(expanded + artifact.expandedSizeBytes <= ArtifactAdmission.MAX_INSTALLATION_BYTES) { "Installation expanded byte budget" }
                    current()
                    Files.move(part, destination, ATOMIC_MOVE, REPLACE_EXISTING)
                    artifact
                } finally { Files.deleteIfExists(part) }
            }
            expanded += verified.expandedSizeBytes
            require(expanded <= ArtifactAdmission.MAX_INSTALLATION_BYTES) { "Installation expanded byte budget" }
            current()
            ArtifactRequest(destination, grant.release.deepCopy())
        }
    }
}
