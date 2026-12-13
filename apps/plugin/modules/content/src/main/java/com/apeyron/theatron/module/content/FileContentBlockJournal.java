package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import java.util.function.Consumer;
import java.util.logging.Logger;

/**
 * Custom-block adapter for Content's shared durable chunk journal. Format-specific encoding and
 * validation stay here; filesystem ordering, retries, backups and quarantine live in
 * {@link FileContentJournal}.
 */
final class FileContentBlockJournal {
    static final int SCHEMA_VERSION = 2;
    static final int LEGACY_SCHEMA_VERSION = 1;
    static final int AUTOMATIC_WRITE_ATTEMPTS = FileContentJournal.AUTOMATIC_WRITE_ATTEMPTS;
    private static final int MAX_RECORDS_PER_FILE = 1 << 20;
    private static final Set<String> LEGACY_RECORD_FIELDS = Set.of(
        "instanceId", "x", "y", "z", "root", "itemKey", "profileRevision", "stateRevision", "fingerprint", "status");
    private static final Set<String> RECORD_FIELDS = Set.of(
        "instanceId", "x", "y", "z", "root", "itemKey", "profileRevision", "stateRevision", "fingerprint", "status", "state", "light");

    record Index(Set<ContentBlockInstance.Chunk> chunks, Map<ContentBlockInstance.Chunk, String> quarantined) {
        Index {
            chunks = Set.copyOf(chunks);
            quarantined = Map.copyOf(quarantined);
        }
    }

    record Loaded(List<ContentBlockInstance> records, String quarantined) {
        Loaded { records = List.copyOf(records); }
    }

    record DrainResult(boolean clean, boolean timedOut, Set<ContentBlockInstance.Chunk> outstanding) {
        DrainResult { outstanding = Set.copyOf(outstanding); }
    }

    private static final FileContentJournal.Codec<ContentBlockInstance> CODEC = new FileContentJournal.Codec<>() {
        @Override public String subject() { return "custom block"; }
        @Override public int currentSchema() { return SCHEMA_VERSION; }
        @Override public int legacySchema() { return LEGACY_SCHEMA_VERSION; }
        @Override public int maximumRecords() { return MAX_RECORDS_PER_FILE; }

        @Override public JsonArray encode(List<ContentBlockInstance> records) {
            JsonArray entries = new JsonArray();
            records.stream()
                .sorted(Comparator.comparingInt((ContentBlockInstance record) -> record.position().y())
                    .thenComparingInt(record -> record.position().z()).thenComparingInt(record -> record.position().x()))
                .forEach(record -> {
                    JsonObject entry = new JsonObject();
                    entry.addProperty("instanceId", record.instanceId().toString());
                    entry.addProperty("x", record.position().x());
                    entry.addProperty("y", record.position().y());
                    entry.addProperty("z", record.position().z());
                    JsonObject root = new JsonObject();
                    root.addProperty("x", record.root().x());
                    root.addProperty("y", record.root().y());
                    root.addProperty("z", record.root().z());
                    entry.add("root", root);
                    entry.addProperty("itemKey", record.itemKey());
                    entry.addProperty("profileRevision", record.profileRevision());
                    entry.addProperty("stateRevision", record.stateRevision());
                    entry.addProperty("fingerprint", record.fingerprint());
                    entry.addProperty("status", record.status().name().toLowerCase(Locale.ROOT));
                    if (record.state().isPresent()) entry.addProperty("state", record.state().get());
                    else entry.add("state", JsonNull.INSTANCE);
                    JsonObject light = new JsonObject();
                    light.addProperty("level", record.light().level());
                    JsonArray cells = new JsonArray();
                    for (BlockPosition position : record.light().cells()) cells.add(cell(position));
                    light.add("cells", cells);
                    entry.add("light", light);
                    entries.add(entry);
                });
            return entries;
        }

        @Override public List<ContentBlockInstance> decode(ContentBlockInstance.Chunk chunk, JsonArray entries, boolean legacy) {
            List<ContentBlockInstance> records = new ArrayList<>();
            Set<BlockPosition> positions = new HashSet<>();
            for (JsonElement raw : entries) {
                JsonObject entry = raw.getAsJsonObject();
                if (!entry.keySet().equals(legacy ? LEGACY_RECORD_FIELDS : RECORD_FIELDS))
                    throw new IllegalArgumentException("unexpected record fields");
                BlockPosition position = new BlockPosition(chunk.worldId(),
                    exact(entry.get("x")), exact(entry.get("y")), exact(entry.get("z")));
                if (!ContentBlockInstance.Chunk.of(position).equals(chunk)) throw new IllegalArgumentException("record outside its chunk");
                if (!positions.add(position)) throw new IllegalArgumentException("duplicate record position");
                JsonObject root = entry.getAsJsonObject("root");
                if (!root.keySet().equals(Set.of("x", "y", "z"))) throw new IllegalArgumentException("unexpected root fields");
                String status = entry.get("status").getAsString();
                if (!status.equals("pending") && !status.equals("committed") && !status.equals("removing")
                    && (legacy || !status.equals("changing"))) throw new IllegalArgumentException("unknown status");
                Optional<String> state = Optional.empty();
                ContentBlockInstance.Light light = ContentBlockInstance.Light.NONE;
                if (!legacy) {
                    JsonElement named = entry.get("state");
                    if (!named.isJsonNull()) state = Optional.of(named.getAsJsonPrimitive().getAsString());
                    JsonObject lit = entry.getAsJsonObject("light");
                    if (!lit.keySet().equals(Set.of("level", "cells"))) throw new IllegalArgumentException("unexpected light fields");
                    List<BlockPosition> cells = new ArrayList<>();
                    for (JsonElement rawCell : lit.getAsJsonArray("cells")) {
                        JsonObject at = rawCell.getAsJsonObject();
                        if (!at.keySet().equals(Set.of("x", "y", "z")))
                            throw new IllegalArgumentException("unexpected light cell fields");
                        cells.add(new BlockPosition(chunk.worldId(), exact(at.get("x")), exact(at.get("y")), exact(at.get("z"))));
                    }
                    light = new ContentBlockInstance.Light(exact(lit.get("level")), cells);
                }
                records.add(new ContentBlockInstance(
                    UUID.fromString(entry.get("instanceId").getAsString()), position,
                    new BlockPosition(chunk.worldId(), exact(root.get("x")), exact(root.get("y")), exact(root.get("z"))),
                    entry.get("itemKey").getAsString(), entry.get("profileRevision").getAsString(),
                    entry.get("stateRevision").getAsBigDecimal().longValueExact(), entry.get("fingerprint").getAsString(),
                    ContentBlockInstance.Status.valueOf(status.toUpperCase(Locale.ROOT)), state, light));
            }
            return List.copyOf(records);
        }
    };

    private final FileContentJournal<ContentBlockInstance> journal;

    FileContentBlockJournal(Path root, AsyncExecutor durable, Logger logger) {
        this(root, durable, logger, () -> LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(25)));
    }

    FileContentBlockJournal(Path root, AsyncExecutor durable, Logger logger, Runnable drainPause) {
        journal = new FileContentJournal<>(root, durable, logger, drainPause, CODEC);
    }

    CompletableFuture<Index> start() {
        return journal.start().thenApply(index -> new Index(index.chunks(), index.quarantined()));
    }

    CompletableFuture<Loaded> load(ContentBlockInstance.Chunk chunk) {
        return journal.load(chunk).thenApply(loaded -> new Loaded(loaded.records(), loaded.quarantined()));
    }

    CompletableFuture<Void> retire() { return journal.retire(); }

    CompletableFuture<Void> write(ContentBlockInstance.Chunk chunk, List<ContentBlockInstance> records) {
        return journal.write(chunk, records);
    }

    CompletableFuture<Void> evidence(ContentBlockInstance.Chunk chunk, UUID instanceId, List<ContentBlockInstance> records,
                                     Map<BlockPosition, String> observed) {
        List<ContentBlockInstance> kept = List.copyOf(records);
        Map<BlockPosition, String> seen = new LinkedHashMap<>(observed);
        String status = kept.get(0).status().name().toLowerCase(Locale.ROOT);
        return journal.evidence(chunk, instanceId, status, () -> {
            JsonObject body = journal.encode(chunk, kept);
            body.addProperty("instanceId", instanceId.toString());
            body.addProperty("interrupted", status);
            JsonArray cells = new JsonArray();
            seen.forEach((at, block) -> {
                JsonObject cell = cell(at);
                cell.addProperty("block", block);
                cells.add(cell);
            });
            body.add("observed", cells);
            return body;
        });
    }

    Set<ContentBlockInstance.Chunk> failing() { return journal.failing(); }
    Map<String, String> diagnostics() { return journal.diagnostics(); }
    Path file(ContentBlockInstance.Chunk chunk) { return journal.file(chunk); }
    Path legacyBackup(ContentBlockInstance.Chunk chunk) { return journal.legacyBackup(chunk); }
    void beforeWrite(Consumer<ContentBlockInstance.Chunk> hook) { journal.beforeWrite(hook); }
    void beforeRead(Consumer<ContentBlockInstance.Chunk> hook) { journal.beforeRead(hook); }

    DrainResult drainForShutdown(Duration timeout) {
        FileContentJournal.DrainResult result = journal.drainForShutdown(timeout);
        return new DrainResult(result.clean(), result.timedOut(), result.outstanding());
    }

    private static JsonObject cell(BlockPosition position) {
        JsonObject cell = new JsonObject();
        cell.addProperty("x", position.x());
        cell.addProperty("y", position.y());
        cell.addProperty("z", position.z());
        return cell;
    }

    private static int exact(JsonElement value) {
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber())
            throw new IllegalArgumentException("coordinate is not a number");
        return value.getAsBigDecimal().intValueExact();
    }
}
