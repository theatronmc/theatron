package com.apeyron.theatron.module.bedrock;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;

/**
 * The one download behind the Bedrock Pack and its mappings (ADR-0152 §3): streamed to a file, no
 * redirects, bounded in bytes and time. The caller verifies the bytes. Never on the main thread.
 */
final class PackDownload {
    private static final Duration DEADLINE = Duration.ofMinutes(2);

    private PackDownload() {}

    static void to(URI source, long maxBytes, Path target) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) source.toURL().openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(10000);
        long deadline = System.nanoTime() + DEADLINE.toNanos();
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new IOException("HTTP " + status);
            if (connection.getContentLengthLong() > maxBytes) throw new IOException("larger than its manifest says");
            try (InputStream input = connection.getInputStream();
                 OutputStream output = Files.newOutputStream(target, StandardOpenOption.CREATE_NEW)) {
                byte[] buffer = new byte[64 * 1024];
                long size = 0;
                for (int read; (read = input.read(buffer)) >= 0; ) {
                    size += read;
                    if (size > maxBytes) throw new IOException("larger than its manifest says");
                    if (System.nanoTime() > deadline) throw new IOException("took longer than " + DEADLINE.toMinutes() + " minutes");
                    output.write(buffer, 0, read);
                }
            }
        } finally {
            connection.disconnect();
        }
    }
}
