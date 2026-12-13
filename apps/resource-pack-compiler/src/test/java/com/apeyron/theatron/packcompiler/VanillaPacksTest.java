package com.apeyron.theatron.packcompiler;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class VanillaPacksTest {
    /**
     * Serves `/flaky` after dropping its first two connections (the JDK client asks again once by
     * itself, so one drop would prove nothing), and answers `/missing` with a 404.
     */
    private static HttpServer server(AtomicInteger requests) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/flaky", exchange -> {
            if (requests.incrementAndGet() <= 2) {
                exchange.close();
                return;
            }
            byte[] body = "ok".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.createContext("/missing", exchange -> {
            requests.incrementAndGet();
            exchange.sendResponseHeaders(404, -1);
            exchange.close();
        });
        server.start();
        return server;
    }

    private static URI uri(HttpServer server, String path) {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path);
    }

    @Test
    void asksAgainWhenTheConnectionFails() throws Exception {
        AtomicInteger requests = new AtomicInteger();
        HttpServer server = server(requests);
        try {
            byte[] body = VanillaPacks.get(HttpClient.newHttpClient(), uri(server, "/flaky"));

            assertEquals("ok", new String(body, StandardCharsets.UTF_8));
            assertEquals(3, requests.get());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void neverAsksAgainForAWrongAnswer() throws Exception {
        AtomicInteger requests = new AtomicInteger();
        HttpServer server = server(requests);
        try {
            IOException error = assertThrows(IOException.class, () -> VanillaPacks.get(HttpClient.newHttpClient(), uri(server, "/missing")));

            assertEquals(uri(server, "/missing") + " answered 404", error.getMessage());
            assertEquals(1, requests.get());
        } finally {
            server.stop(0);
        }
    }
}
