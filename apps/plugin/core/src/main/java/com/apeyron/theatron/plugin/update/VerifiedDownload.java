package com.apeyron.theatron.plugin.update;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpClient;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.HexFormat;

/**
 * Download → verify SHA-256 → keep, or delete on any failure (sprint 20, ADR-0039). The one
 * safety gate the self-updater and the link provisioner share: bytes are streamed to a {@code .part}
 * temp file, hashed as they arrive, and only a digest that matches the pin from the AUTHENTICATED
 * link is allowed to survive. A mismatch, an oversize body, or a non-200 deletes the temp file and
 * returns {@code false} — nothing half-written ever reaches the plugins or update folder.
 *
 * <p>Nothing here touches Bukkit — callers run it on an async worker (ADR-0012).
 */
public final class VerifiedDownload {

    private VerifiedDownload() {}

    /** A generous ceiling so a hung or hostile mirror cannot stream an unbounded body onto disk. */
    public static final long MAX_BYTES = 100L * 1024L * 1024L;

    /** Reports bytes read so far and the total (from Content-Length, or -1 if unknown). */
    @FunctionalInterface
    public interface Progress {
        void accept(long read, long total);
    }

    public static boolean fetch(HttpClient http, HttpRequest request, Path part, String expectedSha256)
            throws Exception {
        return fetch(http, request, part, expectedSha256, null);
    }

    /** Uses the shared distribution limit; progress runs on the calling worker thread. */
    public static boolean fetch(
        HttpClient http, HttpRequest request, Path part, String expectedSha256, Progress onProgress
    ) throws Exception {
        return fetch(http, request, part, expectedSha256, MAX_BYTES, -1, onProgress);
    }

    /**
     * Streams within a byte ceiling and the request's total deadline (two minutes if absent).
     * Only a complete, size-checked, digest-verified file survives. Rejected responses return
     * false; transport, timeout and callback failures propagate after partial-file cleanup.
     * expectedSize = -1 permits an unknown size; otherwise it is an authenticated exact pin.
     */
    public static boolean fetch(
        HttpClient http, HttpRequest request, Path part, String expectedSha256,
        long maxBytes, long expectedSize, Progress onProgress
    ) throws Exception {
        if (maxBytes <= 0 || maxBytes > MAX_BYTES || expectedSize < -1 || expectedSize > maxBytes) {
            throw new IllegalArgumentException("Invalid download byte limits");
        }
        if (expectedSha256 == null || !expectedSha256.matches("[a-fA-F0-9]{64}")) {
            throw new IllegalArgumentException("Invalid download SHA-256");
        }
        Files.createDirectories(part.toAbsolutePath().getParent());
        Files.deleteIfExists(part);
        boolean verified = false;
        long started = System.nanoTime();
        long budget = request.timeout().orElse(Duration.ofMinutes(2)).toNanos();
        var exchange = http.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream());
        try {
            HttpResponse<InputStream> response;
            try {
                response = exchange.get(budget, TimeUnit.NANOSECONDS);
            } catch (TimeoutException timeout) {
                throw new HttpTimeoutException("Download deadline exceeded");
            }
            try (InputStream in = response.body()) {
                if (response.statusCode() != 200) return false;
                long declared = response.headers().firstValueAsLong("content-length").orElse(-1L);
                if (declared > maxBytes || (expectedSize >= 0 && declared >= 0 && declared != expectedSize)) {
                    return false;
                }
                AtomicBoolean timedOut = new AtomicBoolean();
                // A request can finish its headers while its InputStream stalls indefinitely.
                // This per-transfer virtual thread owns the remaining body deadline, and is
                // interrupted on every exit. Closing the HTTP stream unblocks a pending read.
                Thread deadline = Thread.startVirtualThread(() -> {
                    try {
                        long remaining = budget - (System.nanoTime() - started);
                        if (remaining > 0) TimeUnit.NANOSECONDS.sleep(remaining);
                        timedOut.set(true);
                        in.close();
                    } catch (InterruptedException canceled) {
                        Thread.currentThread().interrupt();
                    } catch (java.io.IOException closed) {
                        // The receiving worker observes the timeout and removes its partial file.
                    }
                });
                try {
                    MessageDigest sha = MessageDigest.getInstance("SHA-256");
                    long total = 0;
                    try (OutputStream out = Files.newOutputStream(
                            part, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                        byte[] buffer = new byte[64 * 1024];
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            total += read;
                            if (total > maxBytes || (expectedSize >= 0 && total > expectedSize)) return false;
                            sha.update(buffer, 0, read);
                            out.write(buffer, 0, read);
                            if (onProgress != null) onProgress.accept(total, declared);
                        }
                    }
                    if (timedOut.get() || System.nanoTime() - started >= budget) {
                        throw new HttpTimeoutException("Download deadline exceeded");
                    }
                    verified = (expectedSize < 0 || total == expectedSize)
                        && HexFormat.of().formatHex(sha.digest()).equalsIgnoreCase(expectedSha256);
                    return verified;
                } catch (java.io.IOException failure) {
                    if (timedOut.get()) throw new HttpTimeoutException("Download deadline exceeded");
                    throw failure;
                } finally {
                    deadline.interrupt();
                }
            }
        } catch (Exception failure) {
            verified = false;
            throw failure;
        } finally {
            if (!exchange.isDone()) exchange.cancel(true);
            if (!verified) Files.deleteIfExists(part);
        }
    }

    /** The SHA-256 of an existing file (hex), for the idempotency check. */
    public static String sha256Of(Path file) throws Exception {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream in = Files.newInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) sha.update(buffer, 0, read);
        }
        return HexFormat.of().formatHex(sha.digest());
    }
}
