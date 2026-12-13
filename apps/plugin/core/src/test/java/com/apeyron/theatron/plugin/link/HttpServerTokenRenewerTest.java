package com.apeyron.theatron.plugin.link;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletionException;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class HttpServerTokenRenewerTest {

    private HttpServer server;
    private final AtomicReference<Integer> status = new AtomicReference<>(200);
    private final AtomicReference<String> body =
        new AtomicReference<>("{\"serverToken\":{\"token\":\"fresh-token\",\"expiresIn\":2592000}}");
    private final List<String> seen = new ArrayList<>();
    private final List<String> stored = new ArrayList<>();

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            synchronized (seen) {
                seen.add(exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath()
                    + " " + exchange.getRequestHeaders().getFirst("Authorization")
                    + " " + exchange.getRequestHeaders().getFirst("x-theatron-proof-signature"));
            }
            byte[] bytes = body.get().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status.get(), bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void postsTheCurrentTokenWithAProofAndStoresTheFreshOne() {
        String fresh = renewer(true).renew("old-token").join();

        assertEquals("fresh-token", fresh);
        assertEquals(List.of("POST " + HttpServerTokenRenewer.PATH + " Bearer old-token POST:"
            + HttpServerTokenRenewer.PATH + ":0"), seen);
        assertEquals(List.of("old-token->fresh-token"), stored);
    }

    @Test
    void anEngineRefusalIsTerminal() {
        status.set(401);
        body.set("{}");

        CompletionException failure = assertThrows(CompletionException.class,
            () -> renewer(true).renew("old-token").join());

        assertInstanceOf(ServerTokenRenewer.Refused.class, failure.getCause());
        assertTrue(stored.isEmpty(), "A refused renewal stores nothing");
    }

    @Test
    void anOutageIsRetryableAndStoresNothing() {
        status.set(503);
        body.set("{}");

        CompletionException failure = assertThrows(CompletionException.class,
            () -> renewer(true).renew("old-token").join());

        assertInstanceOf(IOException.class, failure.getCause());
        assertTrue(stored.isEmpty());
    }

    @Test
    void withoutAnInstallationIdentityThereIsNothingToRenewWith() {
        CompletionException failure = assertThrows(CompletionException.class,
            () -> renewer(false).renew("old-token").join());

        assertInstanceOf(ServerTokenRenewer.Refused.class, failure.getCause());
        assertTrue(seen.isEmpty(), "No request without a proof key");
    }

    @Test
    void aFailedSaveStillHandsTheFreshTokenToTheLink() {
        HttpServerTokenRenewer renewer = new HttpServerTokenRenewer(
            Logger.getLogger("test"),
            TheatronHttp.newClient(Executors.newCachedThreadPool()),
            () -> "http://127.0.0.1:" + server.getAddress().getPort(),
            () -> Optional.of((method, path, bytes) -> Map.of(
                "x-theatron-proof-signature", method + ":" + path + ":" + bytes.length)),
            (previous, next) -> {
                throw new IOException("disk full");
            });

        assertEquals("fresh-token", renewer.renew("old-token").join());
    }

    private HttpServerTokenRenewer renewer(boolean withIdentity) {
        return new HttpServerTokenRenewer(
            Logger.getLogger("test"),
            TheatronHttp.newClient(Executors.newCachedThreadPool()),
            () -> "http://127.0.0.1:" + server.getAddress().getPort(),
            () -> withIdentity
                ? Optional.of((method, path, bytes) -> Map.of(
                    "x-theatron-proof-signature", method + ":" + path + ":" + bytes.length))
                : Optional.empty(),
            (previous, next) -> {
                stored.add(previous + "->" + next);
                return true;
            });
    }
}
