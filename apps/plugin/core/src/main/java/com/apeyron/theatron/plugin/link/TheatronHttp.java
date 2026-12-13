package com.apeyron.theatron.plugin.link;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.concurrent.Executor;

/**
 * The one place an {@link HttpClient} is built, so the one thing that is easy to get wrong
 * is impossible to get wrong twice.
 */
public final class TheatronHttp {

    private TheatronHttp() {}

    public static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(15);
    public static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(15);

    /**
     * <b>HTTP/1.1, explicitly.</b>
     *
     * <p>Java's {@code HttpClient} defaults to HTTP/2, which over cleartext means it opens
     * with an h2c upgrade request. The engine does not answer that, and the client then
     * waits for a response that never arrives — a <b>blocking hang</b>, not an error: no
     * exception, no timeout, no log line. Whatever was in flight simply never finishes.
     *
     * <p>A hang produces no evidence, which is what makes it expensive. It is centralised
     * here so that the next component needing HTTP inherits the answer instead of
     * rediscovering the symptom.
     *
     * <p>It is also just correct: RFC 6455 defines the WebSocket handshake over HTTP/1.1.
     *
     * @param executor the pool for response handling and dependent stages. Must NOT be the
     *     single-threaded scheduler used for timers — the handshake completes through the
     *     same thread an earlier stage is still occupying, and the connect stalls.
     */
    public static HttpClient newClient(Executor executor) {
        return HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(CONNECT_TIMEOUT)
            // Explicit, not the default: an upstream pin's host allowlist (ADR-0147 §2) is checked
            // before the request, so a redirect must never carry the download to another host.
            .followRedirects(HttpClient.Redirect.NEVER)
            .executor(executor)
            .build();
    }
}
