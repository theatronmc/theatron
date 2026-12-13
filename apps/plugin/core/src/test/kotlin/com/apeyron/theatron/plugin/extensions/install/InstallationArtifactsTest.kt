package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.host.ArtifactVerifier
import com.apeyron.theatron.extensions.host.HostPlatform
import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.runtime.InstallationProofSigner
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.net.InetSocketAddress
import java.net.http.HttpClient
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

internal class InstallationArtifactsTest {
    @TempDir lateinit var cache: Path
    private val workers = Executors.newVirtualThreadPerTaskExecutor()
    private val client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()
    private lateinit var server: HttpServer
    private lateinit var api: InstallationHttp
    private lateinit var desired: DesiredInstallation
    private lateinit var artifacts: InstallationArtifacts
    private lateinit var platform: HostPlatform
    private val release = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.exampleRelease")))).asJsonObject
    private val original = Files.readAllBytes(Path.of(System.getProperty("theatron.exampleJar")))
    private var delivered = original
    private val downloads = AtomicInteger()
    private val grants = AtomicInteger()
    private val credentials = CopyOnWriteArrayList<Boolean>()
    private val session = InstallationProtocolTest.SESSION

    @BeforeEach fun start() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = workers
        server.start()
        val url = "http://127.0.0.1:${server.address.port}"
        server.createContext("/api/gateway/extensions/artifacts/") { exchange -> exchange.use {
            grants.incrementAndGet()
            val grant = JsonObject().apply {
                addProperty("url", "$url/object?private-signature=ephemeral")
                addProperty("size", original.size); addProperty("expiresInSeconds", 60); add("release", release)
            }.toString().toByteArray()
            exchange.sendResponseHeaders(200, grant.size.toLong()); exchange.responseBody.write(grant)
        } }
        server.createContext("/object") { exchange -> exchange.use {
            downloads.incrementAndGet()
            credentials.add(exchange.requestHeaders.getFirst("Authorization") != null || exchange.requestHeaders.getFirst("x-proof") != null)
            exchange.sendResponseHeaders(200, delivered.size.toLong()); exchange.responseBody.write(delivered)
        } }
        val fixture = InstallationProtocolTest.fixture()
        val lock = fixture.getAsJsonObject("desired").getAsJsonObject("lock")
        lock.add("target", release["target"])
        lock.getAsJsonArray("releases")[0].asJsonObject.apply {
            add("extensionId", release.getAsJsonObject("extension")["id"])
            add("version", release.getAsJsonObject("extension")["version"])
            add("manifestSha256", release["manifestSha256"]); add("artifactSha256", release["artifactSha256"])
        }
        fixture.getAsJsonObject("desired").addProperty("lockDigest", CanonicalJson.digest(lock))
        desired = InstallationProtocol.desired(fixture).desired!!
        platform = HostPlatform(desired.target, if (desired.target == "paper-1.21.4") 21 else 25)
        artifacts = InstallationArtifacts(cache, client, platform)
        api = InstallationHttp(client, url, "installation-secret", InstallationProofSigner { _, _, _ -> mapOf("x-proof" to "private-proof") }, session, true)
    }
    @AfterEach fun stop() { client.shutdownNow(); server.stop(0); workers.shutdownNow() }

    @Test fun realKotlinArtifactIsVerifiedCachedAndRecheckedWithoutStorageCredentials() {
        val requests = artifacts.acquire(api, desired) { true }
        assertEquals(desired.releases.single().artifactSha256, ArtifactVerifier.verify(requests.single(), platform).artifactSha256)
        assertEquals(1, downloads.get())
        artifacts.acquire(api, desired) { true }
        assertEquals(1, downloads.get(), "valid cache should not download again")
        assertEquals(2, grants.get(), "cache reuse still requires current admission")
        Files.write(requests.single().path, ByteArray(original.size))
        artifacts.acquire(api, desired) { true }
        assertEquals(2, downloads.get(), "same-size corrupt cache must be replaced")
        assertEquals(listOf(false, false), credentials)
    }

    @Test fun corruptDownloadAndSupersededWorkCannotProduceVerifiedFiles() {
        delivered = ByteArray(original.size)
        assertThrows(Exception::class.java) { artifacts.acquire(api, desired) { true } }
        Files.list(cache).use { assertEquals(0, it.count()) }
        assertThrows(IllegalStateException::class.java) { artifacts.acquire(api, desired) { false } }
        assertEquals(1, downloads.get())
        delivered = original
        val checks = AtomicInteger()
        // State changes after the grant arrives; there must be no storage fetch or activation input.
        assertThrows(IllegalStateException::class.java) { artifacts.acquire(api, desired) { checks.incrementAndGet() < 3 } }
        assertEquals(1, downloads.get())
        Files.list(cache).use { assertEquals(0, it.count()) }
    }

    @Test fun boundedCacheRemovesOnlyOwnedStaleFilesAndExplicitRemovalNeedsNoArtifacts() {
        val stale = cache.resolve("${"f".repeat(64)}.jar")
        val partial = cache.resolve(".acquiring-123.part")
        val unrelated = cache.resolve("operator-notes.txt")
        listOf(stale, partial, unrelated).forEach { Files.writeString(it, "stale") }
        artifacts.acquire(api, desired) { true }
        assertFalse(Files.exists(stale)); assertFalse(Files.exists(partial)); assertTrue(Files.exists(unrelated))
        assertTrue(artifacts.acquire(api, desired.copy(roots = emptyList(), releases = emptyList(), modules = emptyList())) { true }.isEmpty())
        Files.list(cache).use { assertEquals(listOf(unrelated), it.toList()) }
    }
}
