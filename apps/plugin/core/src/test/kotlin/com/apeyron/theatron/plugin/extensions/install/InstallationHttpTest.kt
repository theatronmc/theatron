package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.runtime.InstallationProofSigner
import com.apeyron.theatron.plugin.runtime.InstallationIdentity
import com.apeyron.theatron.plugin.runtime.InstallationIdentityStore
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.util.Base64
import java.util.HexFormat
import com.google.gson.JsonObject
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.net.InetSocketAddress
import java.net.http.HttpClient
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

internal class InstallationHttpTest {
    private val workers = Executors.newVirtualThreadPerTaskExecutor()
    private val client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()
    private lateinit var server: HttpServer
    private val signatures = CopyOnWriteArrayList<String>()
    private val proofKey = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    private val privatePem = "-----BEGIN PRIVATE KEY-----\n" + Base64.getEncoder().encodeToString(proofKey.private.encoded) + "\n-----END PRIVATE KEY-----"
    private val actualSigner = InstallationIdentityStore.proofSigner(InstallationIdentity(
        "installation", "tenant", "server", "fingerprint", "wrapping", "session-token", privatePem, "unused"))
    private val signer = InstallationProofSigner { method, path, body ->
        signatures.add("$method $path ${String(body, Charsets.UTF_8)}")
        actualSigner.proofHeaders(method, path, body)
    }
    private val session = InstallationProtocolTest.SESSION
    private val url get() = "http://127.0.0.1:${server.address.port}"
    private fun transport(timeout: Duration = Duration.ofSeconds(3)) = InstallationHttp(client, url,
        "session-token", signer, session, true, timeout)

    @BeforeEach fun start() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = workers
        server.start()
    }
    @AfterEach fun stop() { client.shutdownNow(); server.stop(0); workers.shutdownNow() }

    @Test fun exactSignedPathAndCanonicalReportRetriesUseFreshProof() {
        val requests = CopyOnWriteArrayList<Triple<String, String, String>>()
        val verified = CopyOnWriteArrayList<Boolean>()
        server.createContext("/api/gateway/extensions") { exchange -> exchange.use {
            val body = exchange.requestBody.readAllBytes().toString(Charsets.UTF_8)
            val headers = exchange.requestHeaders
            val bodyHash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body.toByteArray()))
            val payload = listOf(exchange.requestMethod, exchange.requestURI.toASCIIString(),
                headers.getFirst("x-theatron-proof-timestamp"), headers.getFirst("x-theatron-proof-nonce"), bodyHash).joinToString("\n")
            val signature = Signature.getInstance("Ed25519").apply { initVerify(proofKey.public); update(payload.toByteArray()) }
            verified.add(bodyHash == headers.getFirst("x-theatron-proof-body-sha256") &&
                signature.verify(Base64.getUrlDecoder().decode(headers.getFirst("x-theatron-proof-signature"))))
            requests.add(Triple(headers.getFirst("Authorization"), headers.getFirst("x-theatron-proof-nonce"), body))
            val response = if (exchange.requestMethod == "GET") InstallationProtocolTest.fixture().toString()
                else "{\"accepted\":true,\"sequence\":1}"
            val bytes = response.toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong()); exchange.responseBody.write(bytes)
        } }
        val transport = transport()
        assertEquals(2, transport.desired().desired!!.generation)
        val report = JsonObject().apply { addProperty("sessionId", session); addProperty("sequence", 1) }
        assertEquals(1, transport.report(report)); assertEquals(1, transport.report(report))
        assertEquals("GET /api/gateway/extensions/desired?sessionId=$session ", signatures[0])
        assertEquals(signatures[1], signatures[2])
        assertTrue(signatures[1].endsWith(CanonicalJson.encode(report)))
        assertEquals(requests[1].third, requests[2].third)
        assertEquals(3, requests.map { it.second }.distinct().size)
        assertEquals(listOf(true, true, true), verified)
        assertTrue(requests.all { it.first == "Bearer session-token" })
    }

    @Test fun localEngineTransportKeepsProofAndNormalInstallationWithoutLocalDevelopmentMode() {
        server.createContext("/api/gateway/extensions/desired") { exchange -> exchange.use {
            assertEquals("Bearer session-token", exchange.requestHeaders.getFirst("Authorization"))
            assertNotNull(exchange.requestHeaders.getFirst("x-theatron-proof-signature"))
            val bytes = InstallationProtocolTest.fixture().toString().toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong()); exchange.responseBody.write(bytes)
        } }
        assertTrue(InstallationHttp.isLoopbackEngine(url))
        assertFalse(InstallationHttp.isLoopbackEngine("http://engine.example"))
        assertFalse(InstallationHttp.isLoopbackEngine("http://localhost.evil.example"))
        assertFalse(InstallationHttp.isLoopbackEngine("http://localhost@engine.example"))
        assertFalse(InstallationHttp.isLoopbackEngine("https://engine.example"))
        val local = InstallationHttp(client, url, "session-token", signer, session, InstallationHttp.isLoopbackEngine(url))
        assertEquals(2, local.desired().desired!!.generation)
    }

    @Test fun localSyncSignsAndSendsAReportLargerThanOneManifest() {
        val received = CopyOnWriteArrayList<String>()
        val hashes = CopyOnWriteArrayList<String>()
        server.createContext("/api/gateway/extensions/local") { exchange -> exchange.use {
            received.add(exchange.requestBody.readAllBytes().toString(Charsets.UTF_8))
            hashes.add(exchange.requestHeaders.getFirst("x-theatron-proof-body-sha256"))
            val response = """{"accepted":true,"extensions":[]}""".toByteArray()
            exchange.sendResponseHeaders(200, response.size.toLong())
            exchange.responseBody.write(response)
        } }
        val report = JsonObject().apply {
            addProperty("sessionId", session)
            addProperty("fixture", "界".repeat(400_000))
        }
        val body = report.toString()
        assertTrue(body.toByteArray().size > CanonicalJson.MAX_BYTES)
        transport().syncLocal(report)
        assertEquals(body, received.single())
        assertEquals("POST /api/gateway/extensions/local $body", signatures.single())
        assertEquals(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body.toByteArray())), hashes.single())
    }

    @Test fun distributionRefreshSignsTheExactDesiredLockAndUsesTheExistingNoticeShape() {
        server.createContext("/api/gateway/extensions/distribution") { exchange -> exchange.use {
            val body = """{"modulePlan":{"state":"conflict","code":"missing-capability","message":"Public contract unavailable"}}""".toByteArray()
            exchange.sendResponseHeaders(200, body.size.toLong()); exchange.responseBody.write(body)
        } }
        val desired = InstallationProtocol.desired(InstallationProtocolTest.fixture()).desired!!
        val notice = transport().distribution(desired)
        assertEquals("conflict", notice.getAsJsonObject("modulePlan")["state"].asString)
        assertEquals("GET /api/gateway/extensions/distribution?sessionId=$session&generation=${desired.generation}&lockDigest=${desired.lockDigest} ", signatures.single())
    }

    @Test fun wrongSessionCannotSubmitAndRedirectsCannotCarryCredentials() {
        var called = false
        server.createContext("/redirect-target") { exchange -> called = true; exchange.close() }
        server.createContext("/api/gateway/extensions/desired") { exchange -> exchange.use {
            exchange.responseHeaders.add("Location", "$url/redirect-target")
            exchange.sendResponseHeaders(302, -1)
        } }
        assertEquals(302, assertThrows(InstallationHttpException::class.java) { transport().desired() }.status)
        assertFalse(called)
        val report = JsonObject().apply { addProperty("sessionId", "another-session"); addProperty("sequence", 1) }
        assertThrows(IllegalArgumentException::class.java) { transport().report(report) }
        assertThrows(IllegalArgumentException::class.java) { InstallationHttp(client, url, "token", signer, session) }
        assertThrows(IllegalArgumentException::class.java) { InstallationHttp(client, "https://user:password@engine.example", "token", signer, session) }
        assertThrows(IllegalArgumentException::class.java) { InstallationHttp(client, "http://engine.example", "token", signer, session, true) }
    }

    @Test fun oversizeAndStalledBodiesAreBounded() {
        val release = CountDownLatch(1)
        val phase = AtomicInteger()
        server.createContext("/api/gateway/extensions/desired") { exchange -> exchange.use {
            exchange.sendResponseHeaders(200, 0)
            if (phase.getAndIncrement() == 0) exchange.responseBody.write(ByteArray(CanonicalJson.MAX_BYTES + 1))
            else {
                exchange.responseBody.write("{".toByteArray()); exchange.responseBody.flush()
                try { release.await(5, TimeUnit.SECONDS) } catch (_: InterruptedException) { Thread.currentThread().interrupt() }
            }
        } }
        assertThrows(Exception::class.java) { transport().desired() }
        try {
            assertTimeoutPreemptively(Duration.ofSeconds(3)) {
                assertThrows(Exception::class.java) { transport(Duration.ofMillis(300)).desired() }
            }
        } finally { release.countDown() }
    }
}
