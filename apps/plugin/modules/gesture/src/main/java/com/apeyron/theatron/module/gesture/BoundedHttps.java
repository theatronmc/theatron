package com.apeyron.theatron.module.gesture;

import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.time.Duration;

/** The one bounded read behind every Gesture download: packs and skins (ADR-0112). */
final class BoundedHttps {
    private BoundedHttps() { }

    /**
     * Reads {@code uri} without following redirects, within 5 s to connect and per read and 20 s
     * overall. More than {@code maxBytes}, or a declared length other than {@code exactBytes} when
     * that is not -1, is refused.
     */
    static byte[] read(URI uri, long maxBytes, long exactBytes) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) uri.toURL().openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(5000);
        long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new IllegalStateException("Gesture download failed with HTTP " + status);
            long length = connection.getContentLengthLong();
            if (length != -1 && (length > maxBytes || exactBytes != -1 && length != exactBytes))
                throw new IllegalStateException("Gesture download size mismatch");
            try (var input = connection.getInputStream(); var output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                long size = 0;
                for (int read; (read = input.read(buffer)) >= 0;) {
                    size += read;
                    if (size > maxBytes || System.nanoTime() > deadline) throw new IllegalStateException("Gesture download exceeds its bounds");
                    output.write(buffer, 0, read);
                }
                return output.toByteArray();
            }
        } finally {
            connection.disconnect();
        }
    }
}
