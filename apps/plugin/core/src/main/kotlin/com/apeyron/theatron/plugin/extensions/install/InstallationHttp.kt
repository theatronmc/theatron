package com.apeyron.theatron.plugin.extensions.install

import com.apeyron.theatron.extensions.standard.CanonicalJson
import com.apeyron.theatron.plugin.runtime.InstallationProofSigner
import com.google.gson.JsonObject
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.HttpTimeoutException
import java.nio.ByteBuffer
import java.time.Duration
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Flow
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicReference

/** One installation session's authenticated transport; caller owns worker and HttpClient lifetime. */
internal class InstallationHttp(
    private val http: HttpClient,
    engineUrl: String,
    private val token: String,
    private val signer: InstallationProofSigner,
    val sessionId: String,
    private val allowLoopbackHttp: Boolean = false,
    private val timeout: Duration = Duration.ofSeconds(15),
) {
    companion object {
        /** Local Engine development keeps normal installation/proof checks; only transport is loopback HTTP. */
        fun isLoopbackEngine(value: String): Boolean = runCatching {
            val uri = URI.create(value)
            uri.scheme == "http" && uri.rawUserInfo == null && uri.host in setOf("localhost", "127.0.0.1", "[::1]")
        }.getOrDefault(false)
    }
    private val base = URI.create(engineUrl.trimEnd('/'))
    init {
        InstallationProtocol.session(sessionId)
        require(token.isNotBlank() && !timeout.isNegative && !timeout.isZero)
        require(http.followRedirects() == HttpClient.Redirect.NEVER) { "Installation credentials must not follow redirects" }
        validateUrl(base)
        require(base.rawQuery == null && (base.rawPath.isNullOrEmpty() || base.rawPath == "/")) { "Engine URL must identify an origin" }
    }

    fun desired(): DesiredResponse = InstallationProtocol.desired(json("GET", "/api/gateway/extensions/desired?sessionId=$sessionId"))

    fun grant(desired: DesiredInstallation, pin: ReleasePin): ArtifactGrant {
        require(pin in desired.releases)
        val path = "/api/gateway/extensions/artifacts/${pin.releaseId}?sessionId=$sessionId&generation=${desired.generation}&lockDigest=${desired.lockDigest}"
        return InstallationProtocol.grant(json("GET", path), desired, pin).also { validateUrl(URI.create(it.url)) }
    }

    fun distribution(desired: DesiredInstallation): JsonObject = json("GET",
        "/api/gateway/extensions/distribution?sessionId=$sessionId&generation=${desired.generation}&lockDigest=${desired.lockDigest}")

    fun report(body: JsonObject): Int {
        require(body.text("sessionId") == sessionId)
        val sequence = body.integer("sequence")
        val response = json("POST", "/api/gateway/extensions/observations", body)
        response.fields("accepted", "sequence")
        require(response["accepted"].isJsonPrimitive && response["accepted"].asJsonPrimitive.isBoolean
            && response["accepted"].asBoolean && response.integer("sequence") == sequence) { "Observation acknowledgement mismatch" }
        return sequence
    }

    /** Replaces what the Engine knows about this server's local extensions; the Engine treats it as untrusted input. */
    fun syncLocal(body: JsonObject) {
        require(body.text("sessionId") == sessionId)
        // A report may contain multiple individually canonical manifests and exceed their per-document byte limit.
        val response = requestJson("POST", "/api/gateway/extensions/local", body.toString().toByteArray(Charsets.UTF_8))
        response.fields("accepted", "extensions")
        require(response["accepted"].isJsonPrimitive && response["accepted"].asJsonPrimitive.isBoolean && response["accepted"].asBoolean) {
            "Local extension report refused"
        }
    }

    private fun validateUrl(url: URI) {
        require(url.host != null && url.rawUserInfo == null && url.rawFragment == null) { "Invalid installation URL" }
        require(url.scheme == "https" || (allowLoopbackHttp && url.scheme == "http"
            && url.host in setOf("localhost", "127.0.0.1", "[::1]"))) { "Installation transport requires HTTPS" }
    }

    private fun json(method: String, path: String, body: JsonObject? = null): JsonObject =
        requestJson(method, path, body?.let { CanonicalJson.encode(it).toByteArray(Charsets.UTF_8) })

    private fun requestJson(method: String, path: String, body: ByteArray?): JsonObject {
        val bytes = body ?: byteArrayOf()
        val builder = HttpRequest.newBuilder(URI.create("$base$path")).timeout(timeout)
            .header("Authorization", "Bearer $token").header("Accept", "application/json")
        if (body != null) builder.header("Content-Type", "application/json")
        signer.proofHeaders(method, path, bytes).forEach { (key, value) -> builder.header(key, value) }
        val request = builder.method(method, if (body == null) HttpRequest.BodyPublishers.noBody()
            else HttpRequest.BodyPublishers.ofByteArray(bytes)).build()
        val subscriber = AtomicReference<BoundedJsonBody>()
        val response = http.sendAsync(request) { BoundedJsonBody().also { subscriber.set(it) } }
        try {
            val received = response.get(timeout.toNanos(), TimeUnit.NANOSECONDS)
            if (received.statusCode() !in 200..299) throw InstallationHttpException(received.statusCode())
            return InstallationJson.parse(received.body())
        } catch (deadline: TimeoutException) {
            throw HttpTimeoutException("Installation response deadline exceeded")
        } finally {
            response.cancel(true)
            subscriber.get()?.cancel()
        }
    }
}

/** Only status escapes; server bodies can contain diagnostics or secrets and are never logged here. */
internal class InstallationHttpException(val status: Int) : Exception("Installation request failed ($status)")

/** Backpressure plus an allocation ceiling; completing headers alone never satisfies the deadline. */
private class BoundedJsonBody : HttpResponse.BodySubscriber<ByteArray> {
    private val result = CompletableFuture<ByteArray>()
    private val bytes = ByteArrayOutputStream()
    private var subscription: Flow.Subscription? = null
    override fun getBody() = result
    @Synchronized override fun onSubscribe(value: Flow.Subscription) {
        if (subscription != null || result.isDone) value.cancel()
        else { subscription = value; value.request(1) }
    }
    @Synchronized override fun onNext(items: List<ByteBuffer>) {
        if (result.isDone) return
        if (items.sumOf { it.remaining().toLong() } + bytes.size() > CanonicalJson.MAX_BYTES) {
            result.completeExceptionally(IllegalArgumentException("JSON response byte limit"))
            subscription?.cancel()
            return
        }
        items.forEach { buffer -> bytes.write(ByteArray(buffer.remaining()).also { buffer.get(it) }) }
        subscription?.request(1)
    }
    @Synchronized override fun onError(error: Throwable) { result.completeExceptionally(error) }
    @Synchronized override fun onComplete() { result.complete(bytes.toByteArray()) }
    @Synchronized fun cancel() { subscription?.cancel(); result.cancel(true) }
}
