package com.apeyron.theatron.module.permissions;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

/** Durable, bounded UUID snapshots used by request/ack reconciliation paging. */
final class PermissionUserSnapshotStore {
    private static final int MAX_SNAPSHOTS = 16;
    private final File directory;

    PermissionUserSnapshotStore(File directory) { this.directory = directory; }

    synchronized List<UUID> getOrCreate(String snapshotId, List<UUID> captured) throws Exception {
        File file = file(snapshotId);
        if (file.isFile()) return read(file);
        directory.mkdirs();
        cleanup();
        JsonArray values = new JsonArray();
        captured.stream().sorted(Comparator.comparing(UUID::toString)).forEach(value -> values.add(value.toString()));
        File replacement = new File(directory, snapshotId + ".tmp");
        Files.writeString(replacement.toPath(), values.toString(), StandardCharsets.UTF_8);
        Files.move(replacement.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        return List.copyOf(captured.stream().sorted(Comparator.comparing(UUID::toString)).toList());
    }

    synchronized List<UUID> find(String snapshotId) throws Exception {
        File file = file(snapshotId);
        return file.isFile() ? read(file) : null;
    }

    synchronized void close(String snapshotId) throws Exception {
        Files.deleteIfExists(file(snapshotId).toPath());
    }

    private File file(String snapshotId) {
        UUID.fromString(snapshotId);
        return new File(directory, snapshotId + ".json");
    }

    private static List<UUID> read(File file) throws Exception {
        JsonArray values = JsonParser.parseString(Files.readString(file.toPath(), StandardCharsets.UTF_8)).getAsJsonArray();
        return values.asList().stream().map(JsonElement::getAsString).map(UUID::fromString).toList();
    }

    private void cleanup() {
        File[] files = directory.listFiles((ignored, name) -> name.endsWith(".json"));
        if (files == null || files.length < MAX_SNAPSHOTS) return;
        java.util.Arrays.stream(files).sorted(Comparator.comparingLong(File::lastModified))
            .limit(files.length - MAX_SNAPSHOTS + 1L).forEach(File::delete);
    }
}
