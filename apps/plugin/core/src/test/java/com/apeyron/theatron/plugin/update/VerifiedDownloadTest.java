package com.apeyron.theatron.plugin.update;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpTimeoutException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class VerifiedDownloadTest {
    @TempDir Path temp;
    HttpServer server;
    ExecutorService workers;
    HttpClient client;
    final byte[] bytes = "verified extension bytes".getBytes(java.nio.charset.StandardCharsets.UTF_8);

    @BeforeEach void start() throws Exception {
        workers = Executors.newVirtualThreadPerTaskExecutor();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(workers);
        server.start();
        client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    }

    @AfterEach void stop() {
        client.shutdownNow();
        server.stop(0);
        workers.shutdownNow();
    }

    HttpRequest request(String path, Duration timeout) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path))
            .timeout(timeout).build();
    }

    String digest() throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    void serve(String path, int status, long length) {
        server.createContext(path, exchange -> {
            try (exchange) {
                exchange.sendResponseHeaders(status, length);
                exchange.getResponseBody().write(bytes);
            }
        });
    }

    @Test void verifiedBytesSurviveAndProgressStaysOnCaller() throws Exception {
        serve("/ok", 200, bytes.length);
        Path part = temp.resolve("nested/artifact.part");
        Thread caller = Thread.currentThread();
        assertTrue(VerifiedDownload.fetch(client, request("/ok", Duration.ofSeconds(5)), part,
            digest(), 1024, bytes.length, (read, total) -> {
                assertSame(caller, Thread.currentThread());
                assertTrue(read <= bytes.length);
                assertEquals(bytes.length, total);
            }));
        assertArrayEquals(bytes, Files.readAllBytes(part));
    }

    @Test void rejectedBodiesAndDigestMismatchLeaveNoPartialFile() throws Exception {
        serve("/not-found", 404, bytes.length);
        serve("/ok", 200, bytes.length);
        serve("/chunked", 200, 0);
        Path part = temp.resolve("artifact.part");
        for (String path : new String[]{"/not-found", "/ok", "/chunked"}) {
            Files.writeString(part, "previous partial bytes");
            assertFalse(VerifiedDownload.fetch(client, request(path, Duration.ofSeconds(5)), part,
                digest(), bytes.length - 1, -1, null));
            assertFalse(Files.exists(part), path);
        }
        assertFalse(VerifiedDownload.fetch(client, request("/ok", Duration.ofSeconds(5)), part,
            "0".repeat(64)));
        assertFalse(Files.exists(part));
        assertFalse(VerifiedDownload.fetch(client, request("/chunked", Duration.ofSeconds(5)), part,
            digest(), 1024, bytes.length + 1, null));
        assertFalse(Files.exists(part));
    }

    @Test void callbackFailureDeletesWrittenBytes() throws Exception {
        serve("/ok", 200, bytes.length);
        Path part = temp.resolve("artifact.part");
        assertThrows(IllegalStateException.class, () -> VerifiedDownload.fetch(client,
            request("/ok", Duration.ofSeconds(5)), part, digest(), (read, total) -> {
                throw new IllegalStateException("canceled by owner");
            }));
        assertFalse(Files.exists(part));
    }

    @Test void truncatedTransferDeletesWrittenBytes() throws Exception {
        serve("/short", 200, bytes.length + 100);
        Path part = temp.resolve("artifact.part");
        assertThrows(Exception.class, () -> VerifiedDownload.fetch(client,
            request("/short", Duration.ofSeconds(2)), part, digest()));
        assertFalse(Files.exists(part));
    }

    @Test void bodyStallHonorsTotalDeadlineAndDeletesPartialFile() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        server.createContext("/stall", exchange -> {
            try (exchange) {
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write(bytes);
                exchange.getResponseBody().flush();
                try { release.await(10, TimeUnit.SECONDS); }
                catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            }
        });
        Path part = temp.resolve("artifact.part");
        try {
            assertTimeoutPreemptively(Duration.ofSeconds(4), () ->
                assertThrows(HttpTimeoutException.class, () -> VerifiedDownload.fetch(client,
                    request("/stall", Duration.ofMillis(500)), part, digest())));
            assertFalse(Files.exists(part));
        } finally {
            release.countDown();
        }
    }

    @Test void interruptedDownloadCleansUp() throws Exception {
        CountDownLatch receiving = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        server.createContext("/interrupt", exchange -> {
            try (exchange) {
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write(bytes);
                exchange.getResponseBody().flush();
                try { release.await(10, TimeUnit.SECONDS); }
                catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            }
        });
        Path part = temp.resolve("artifact.part");
        Thread download = Thread.startVirtualThread(() -> {
            try {
                VerifiedDownload.fetch(client, request("/interrupt", Duration.ofSeconds(5)), part,
                    digest(), (read, total) -> receiving.countDown());
            } catch (Exception expected) { /* Cancellation is the assertion below. */ }
        });
        try {
            assertTrue(receiving.await(3, TimeUnit.SECONDS));
            download.interrupt();
            download.join(2000);
            assertFalse(download.isAlive(), "interrupt must release the receiving worker");
            assertFalse(Files.exists(part));
        } finally {
            release.countDown();
            download.interrupt();
            download.join(6000);
        }
    }
}
