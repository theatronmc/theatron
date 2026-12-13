package com.apeyron.theatron.plugin.files;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.FileSystemException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HexFormat;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * The content token that stands in for a file's SHA-256 wherever one leaves the server (ADR-0130):
 * HMAC-SHA256 under a random per-installation key, lowercase hex. A plain digest next to masked content
 * would let anyone holding both brute-force a short masked secret offline; the keyed token cannot be
 * recomputed without the key, which never leaves this folder.
 */
final class FileTokens {
    static final int KEY_BYTES = 32;
    private static final String ALGORITHM = "HmacSHA256";

    private final Path keyFile;
    private SecretKeySpec key;

    /** @param keyFile created on first use, owner-only where the file system has POSIX permissions */
    FileTokens(Path keyFile) {
        this.keyFile = keyFile.toAbsolutePath().normalize();
    }

    String of(byte[] bytes) throws IOException {
        return HexFormat.of().formatHex(mac().doFinal(bytes));
    }

    String of(Path file) throws IOException {
        Mac mac = mac();
        try (InputStream input = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            input.transferTo(new OutputStream() {
                @Override public void write(int value) {
                    mac.update((byte) value);
                }

                @Override public void write(byte[] bytes, int offset, int length) {
                    mac.update(bytes, offset, length);
                }
            });
        }
        return HexFormat.of().formatHex(mac.doFinal());
    }

    /** A fresh MAC under the installation key, for a caller that tokenizes a stream as it writes it. */
    Mac mac() throws IOException {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key());
            return mac;
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Constant-time comparison, so a guessed token learns nothing from timing. */
    static boolean same(String actual, String expected) {
        return MessageDigest.isEqual(actual.getBytes(StandardCharsets.US_ASCII), expected.getBytes(StandardCharsets.US_ASCII));
    }

    private synchronized SecretKeySpec key() throws IOException {
        if (key == null) {
            if (!Files.exists(keyFile, LinkOption.NOFOLLOW_LINKS)) create();
            byte[] bytes;
            try (InputStream input = Files.newInputStream(keyFile, LinkOption.NOFOLLOW_LINKS)) {
                bytes = input.readNBytes(KEY_BYTES + 1);
            }
            if (bytes.length != KEY_BYTES) throw new IOException("Corrupt file token key: " + keyFile);
            key = new SecretKeySpec(bytes, ALGORITHM);
        }
        return key;
    }

    /** Writes the key whole under a temp name, then links it into place so a racing instance cannot replace it. */
    private void create() throws IOException {
        Path folder = keyFile.getParent();
        Files.createDirectories(folder);
        boolean posix = folder.getFileSystem().supportedFileAttributeViews().contains("posix");
        Path temporary = posix
            ? Files.createTempFile(folder, ".theatron-key-", ".tmp",
                PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))
            : Files.createTempFile(folder, ".theatron-key-", ".tmp");
        try {
            byte[] bytes = new byte[KEY_BYTES];
            new SecureRandom().nextBytes(bytes);
            try (FileChannel channel = FileChannel.open(temporary, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS)) {
                channel.write(ByteBuffer.wrap(bytes));
                channel.force(true);
            }
            try {
                Files.createLink(keyFile, temporary);
            } catch (FileAlreadyExistsException raced) {
                return;
            } catch (UnsupportedOperationException | FileSystemException noHardLinks) {
                try {
                    Files.move(temporary, keyFile);
                } catch (FileAlreadyExistsException raced) {
                    return;
                }
            }
            DurableFiles.syncFolder(folder);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }
}
