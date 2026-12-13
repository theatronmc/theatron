package com.apeyron.theatron.plugin.files;

import com.apeyron.theatron.api.files.FileBackup;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Server File Backups (ADR-0130): one {@code <id>.bin} copy and one {@code <id>.json} record per backup, kept
 * while it is among the newest per path, young enough, and inside the total byte budget, oldest evicted first.
 */
final class FileBackups {
    record Limits(long maxFileBytes, int perPath, Duration maxAge, long totalBytes) {
        static final Limits DEFAULT = new Limits(64L * 1024 * 1024, 20, Duration.ofDays(7), 256L * 1024 * 1024);
    }

    /** {@code permissions} are the original file's POSIX permissions, or null where none were recorded. */
    record Stored(String id, String path, Instant createdAt, long size, Set<PosixFilePermission> permissions, Path data) {}

    private static final String DATA = ".bin";
    private static final String RECORD = ".json";
    private static final Comparator<Stored> NEWEST_FIRST = Comparator.comparing(Stored::createdAt).reversed()
        .thenComparing(Stored::id);

    private final Path folder;
    private final Limits limits;
    private final Clock clock;

    FileBackups(Path folder, Limits limits, Clock clock) {
        this.folder = folder.toAbsolutePath().normalize();
        this.limits = limits;
        this.clock = clock;
    }

    boolean keeps(long size) {
        return size <= limits.maxFileBytes();
    }

    /**
     * Copies {@code file} as a backup of {@code path}, owner-only, with the file's POSIX permissions recorded so a
     * restore after a delete gives an executable back its exec bit; call {@link #prune()} once the change is done.
     */
    String keep(String path, Path file) throws IOException {
        Files.createDirectories(folder);
        if (Files.isSymbolicLink(folder)) throw new IOException("Backup folder cannot be a symbolic link");
        String id = UUID.randomUUID().toString();
        long size = Files.size(file);
        try (InputStream content = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            DurableFiles.replace(folder.resolve(id + DATA), content, DurableFiles.ATOMIC, null, DurableFiles.PRIVATE);
        }
        JsonObject record = new JsonObject();
        record.addProperty("path", path);
        record.addProperty("createdAt", clock.instant().toString());
        record.addProperty("size", size);
        Set<PosixFilePermission> permissions = permissions(file);
        if (permissions != null) record.addProperty("permissions", PosixFilePermissions.toString(permissions));
        DurableFiles.replace(
            folder.resolve(id + RECORD),
            new ByteArrayInputStream(record.toString().getBytes(StandardCharsets.UTF_8)),
            DurableFiles.ATOMIC, null, DurableFiles.PRIVATE);
        return id;
    }

    private static Set<PosixFilePermission> permissions(Path file) throws IOException {
        try {
            return Files.getPosixFilePermissions(file, LinkOption.NOFOLLOW_LINKS);
        } catch (UnsupportedOperationException notPosix) {
            return null;
        }
    }

    List<FileBackup> list(String path) throws IOException {
        return stored().stream()
            .filter(backup -> backup.path().equals(path))
            .map(backup -> new FileBackup(backup.id(), backup.createdAt(), backup.size()))
            .toList();
    }

    /** The backup with this id, or null. */
    Stored find(String id) throws IOException {
        return stored().stream().filter(backup -> backup.id().equals(id)).findFirst().orElse(null);
    }

    void prune() throws IOException {
        Instant oldest = clock.instant().minus(limits.maxAge());
        Map<String, Integer> perPath = new HashMap<>();
        long total = 0;
        boolean full = false;
        List<Stored> evicted = new ArrayList<>();
        for (Stored backup : stored()) {
            int rank = perPath.merge(backup.path(), 1, Integer::sum);
            boolean kept = rank <= limits.perPath() && !backup.createdAt().isBefore(oldest);
            if (kept && (full || total + backup.size() > limits.totalBytes())) {
                full = true;
                kept = false;
            }
            if (kept) total += backup.size();
            else evicted.add(backup);
        }
        for (Stored backup : evicted) {
            Files.deleteIfExists(folder.resolve(backup.id() + RECORD));
            Files.deleteIfExists(backup.data());
        }
    }

    /** Every readable backup, newest first. */
    private List<Stored> stored() throws IOException {
        if (!Files.isDirectory(folder, LinkOption.NOFOLLOW_LINKS)) return List.of();
        List<Stored> backups = new ArrayList<>();
        try (DirectoryStream<Path> records = Files.newDirectoryStream(folder, "*" + RECORD)) {
            for (Path record : records) {
                String name = record.getFileName().toString();
                Stored backup = read(name.substring(0, name.length() - RECORD.length()), record);
                if (backup != null) backups.add(backup);
            }
        }
        backups.sort(NEWEST_FIRST);
        return backups;
    }

    private Stored read(String id, Path record) {
        try {
            UUID.fromString(id);
            JsonObject value = JsonParser.parseString(Files.readString(record)).getAsJsonObject();
            Path data = folder.resolve(id + DATA);
            if (!Files.isRegularFile(data, LinkOption.NOFOLLOW_LINKS)) return null;
            return new Stored(
                id,
                value.get("path").getAsString(),
                Instant.parse(value.get("createdAt").getAsString()),
                value.get("size").getAsLong(),
                value.has("permissions") ? PosixFilePermissions.fromString(value.get("permissions").getAsString()) : null,
                data);
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }
}
