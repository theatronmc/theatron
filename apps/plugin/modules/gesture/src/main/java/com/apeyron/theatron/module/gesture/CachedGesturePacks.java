package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;

final class CachedGesturePacks implements GesturePackSource {
    private static final boolean WINDOWS = System.getProperty("os.name", "").startsWith("Windows");
    private final Path directory;
    private final GesturePackSource remote;
    private final java.util.Map<Path, Pending> pending = new java.util.HashMap<>();
    private static final class Pending { int references; boolean kept; }
    CachedGesturePacks(Path directory, GesturePackSource remote) { this.directory = directory; this.remote = remote; }

    @Override public byte[] read(RuntimeResourcePackManifest manifest) throws Exception {
        Path path = directory.resolve(manifest.artifactSha256() + ".zip");
        if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) return remote.read(manifest);
        try (var channel = FileChannel.open(path, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            if (channel.size() != manifest.sizeBytes()) throw new IllegalStateException("Cached Gesture pack size mismatch");
            byte[] bytes = new byte[Math.toIntExact(manifest.sizeBytes())];
            ByteBuffer buffer = ByteBuffer.wrap(bytes);
            while (buffer.hasRemaining()) if (channel.read(buffer) < 0) throw new IllegalStateException("Truncated cached Gesture pack");
            if (channel.size() != bytes.length) throw new IllegalStateException("Cached Gesture pack changed during read");
            return bytes;
        }
    }

    @Override public synchronized Retention retain(RuntimeResourcePackManifest manifest, byte[] bytes) throws Exception {
        Files.createDirectories(directory);
        if (Files.isSymbolicLink(directory)) throw new IllegalStateException("Gesture cache cannot be a symbolic link");
        Path destination = directory.resolve(manifest.artifactSha256() + ".zip");
        if (pending.containsKey(destination)) return reservation(destination, pending.get(destination));
        if (Files.exists(destination, LinkOption.NOFOLLOW_LINKS)) return Retention.NONE;
        long used = bytes.length;
        if (used > 512L * 1024 * 1024) throw new IllegalStateException("Gesture cache byte limit");
        int count = 0;
        try (var entries = Files.newDirectoryStream(directory)) {
            for (Path path : entries) {
                if (++count >= 512 || Files.isSymbolicLink(path)) throw new IllegalStateException("Gesture cache inventory limit");
                used += Files.size(path);
                if (used > 512L * 1024 * 1024) throw new IllegalStateException("Gesture cache byte limit");
            }
        }
        Path temporary = Files.createTempFile(directory, "gesture-", ".part");
        try {
            try (var channel = FileChannel.open(temporary, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS)) {
                ByteBuffer buffer = ByteBuffer.wrap(bytes);
                while (buffer.hasRemaining()) channel.write(buffer);
                channel.force(true);
            }
            Files.move(temporary, destination, StandardCopyOption.ATOMIC_MOVE);
            syncDirectory();
        } finally { Files.deleteIfExists(temporary); }
        var entry = new Pending();
        pending.put(destination, entry);
        return reservation(destination, entry);
    }

    /** Windows cannot open a directory as a channel; NTFS journals the rename, so the pack is whole or absent. */
    private void syncDirectory() throws java.io.IOException {
        try (var channel = FileChannel.open(directory, StandardOpenOption.READ)) { channel.force(true); }
        catch (java.nio.file.AccessDeniedException refused) { if (!WINDOWS) throw refused; }
    }

    private Retention reservation(Path path, Pending entry) {
        entry.references++;
        return new Retention() {
            private boolean released;
            @Override public void keep() {
                synchronized (CachedGesturePacks.this) {
                    if (released) return;
                    entry.kept = true; released = true;
                    if (--entry.references == 0) pending.remove(path);
                }
            }
            @Override public void close() throws Exception {
                synchronized (CachedGesturePacks.this) {
                    if (released) return;
                    if (entry.references == 1 && !entry.kept) Files.deleteIfExists(path);
                    released = true;
                    if (--entry.references == 0) pending.remove(path);
                }
            }
        };
    }
}
