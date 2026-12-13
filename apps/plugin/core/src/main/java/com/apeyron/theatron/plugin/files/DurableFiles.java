package com.apeyron.theatron.plugin.files;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.Channels;
import java.nio.channels.FileChannel;
import java.nio.file.AccessDeniedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFileAttributeView;
import java.nio.file.attribute.PosixFileAttributes;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;

import javax.crypto.Mac;

/** Crash-safe replacement of one file: a synced temp file in the same folder, an atomic move, a synced folder. */
final class DurableFiles {
    private static final boolean WINDOWS = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");

    /** What a new file gets where the file system has POSIX permissions: what a typical umask leaves. */
    static final Set<PosixFilePermission> SHARED = PosixFilePermissions.fromString("rw-r--r--");
    /** Owner-only, for copies of server files that may hold secrets. */
    static final Set<PosixFilePermission> PRIVATE = PosixFilePermissions.fromString("rw-------");

    /** The last step of a replacement; the kernel's is an atomic move, a test's may fail. */
    @FunctionalInterface
    interface Commit {
        void move(Path temporary, Path target) throws IOException;
    }

    static final Commit ATOMIC = (temporary, target) -> Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE);

    private DurableFiles() {}

    /**
     * Replaces {@code target} with {@code content}. An existing target keeps its POSIX permissions (and its
     * owner and group where this process may set them); a new one gets {@code newPermissions}.
     *
     * @return the {@link FileTokens} token of what was written, or null without {@code tokens}
     */
    static String replace(
        Path target, InputStream content, Commit commit, FileTokens tokens, Set<PosixFilePermission> newPermissions
    ) throws IOException {
        Path folder = target.getParent();
        Path temporary = Files.createTempFile(folder, ".theatron-", ".tmp");
        try {
            Mac mac = tokens == null ? null : tokens.mac();
            try (FileChannel channel = FileChannel.open(temporary, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
                 OutputStream output = Channels.newOutputStream(channel)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = content.read(buffer)) >= 0) {
                    if (mac != null) mac.update(buffer, 0, read);
                    output.write(buffer, 0, read);
                }
                channel.force(true);
            }
            carryPermissions(target, temporary, newPermissions);
            commit.move(temporary, target);
            syncFolder(folder);
            return mac == null ? null : HexFormat.of().formatHex(mac.doFinal());
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    /** A temp file is created owner-only, and the atomic move keeps that; editing start.sh must not drop its exec bit. */
    private static void carryPermissions(Path target, Path temporary, Set<PosixFilePermission> newPermissions)
        throws IOException {
        PosixFileAttributeView view = Files.getFileAttributeView(temporary, PosixFileAttributeView.class, LinkOption.NOFOLLOW_LINKS);
        if (view == null) return;
        PosixFileAttributes existing;
        try {
            existing = Files.readAttributes(target, PosixFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        } catch (NoSuchFileException absent) {
            if (newPermissions != null) view.setPermissions(newPermissions);
            return;
        }
        try {
            view.setGroup(existing.group());
        } catch (IOException | SecurityException notPermitted) {
            // Only a member of the group may set it; the file keeps this process's group.
        }
        try {
            view.setOwner(existing.owner());
        } catch (IOException | SecurityException notPermitted) {
            // Only a privileged process may give a file away; the file keeps this process as its owner.
        }
        view.setPermissions(existing.permissions());
    }

    /** Windows cannot open a folder as a channel; NTFS journals the rename, so the file is whole or absent. */
    static void syncFolder(Path folder) throws IOException {
        try (FileChannel channel = FileChannel.open(folder, StandardOpenOption.READ)) {
            channel.force(true);
        } catch (AccessDeniedException refused) {
            if (!WINDOWS) throw refused;
        }
    }
}
