package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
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
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import java.util.function.Consumer;
import java.util.logging.Logger;

/**
 * Furniture adapter for Content's shared durable chunk journal. Format-specific encoding and
 * validation stay here; filesystem ordering, retries, backups and quarantine live in
 * {@link FileContentJournal}.
 */
final class FileContentFurnitureJournal {
    static final int SCHEMA_VERSION = 2;
    static final int LEGACY_SCHEMA_VERSION = 1;
    static final int AUTOMATIC_WRITE_ATTEMPTS = FileContentJournal.AUTOMATIC_WRITE_ATTEMPTS;
    static final int MAX_RECORDS_PER_FILE = ContentBlockRuntime.MAX_CACHED_INSTANCES;
    private static final Set<String> RECORD_FIELDS = Set.of("instanceId", "itemKey", "anchor", "orientation", "profileRevision",
        "stateRevision", "entities", "cells", "blocking", "status");
    private static final String STATE_FIELD = "state";

    record Index(Set<ContentBlockInstance.Chunk> chunks, Map<ContentBlockInstance.Chunk, String> quarantined) {
        Index {
            chunks = Set.copyOf(chunks);
            quarantined = Map.copyOf(quarantined);
        }
    }

    record Loaded(List<ContentFurnitureInstance> records, String quarantined) {
        Loaded { records = List.copyOf(records); }
    }

    record DrainResult(boolean clean, boolean timedOut, Set<ContentBlockInstance.Chunk> outstanding) {
        DrainResult { outstanding = Set.copyOf(outstanding); }
    }

    private static final FileContentJournal.Codec<ContentFurnitureInstance> CODEC = new FileContentJournal.Codec<>() {
        @Override public String subject() { return "furniture"; }
        @Override public int currentSchema() { return SCHEMA_VERSION; }
        @Override public int legacySchema() { return LEGACY_SCHEMA_VERSION; }
        @Override public int maximumRecords() { return MAX_RECORDS_PER_FILE; }

        @Override public JsonArray encode(List<ContentFurnitureInstance> records) {
            JsonArray entries = new JsonArray();
            records.stream().sorted(Comparator.comparing(record -> record.instanceId().toString())).forEach(record -> {
                JsonObject entry = new JsonObject();
                entry.addProperty("instanceId", record.instanceId().toString());
                entry.addProperty("itemKey", record.itemKey());
                entry.add("anchor", cell(record.anchor()));
                entry.addProperty("orientation", record.orientation());
                entry.addProperty("profileRevision", record.profileRevision());
                entry.addProperty("stateRevision", record.stateRevision());
                JsonArray entities = new JsonArray();
                record.entities().forEach(entity -> entities.add(entity.toString()));
                entry.add("entities", entities);
                entry.add("cells", cells(record.cells()));
                entry.add("blocking", cells(record.blocking()));
                entry.addProperty("status", record.status().name().toLowerCase(Locale.ROOT));
                record.state().ifPresent(state -> entry.addProperty(STATE_FIELD, state));
                entries.add(entry);
            });
            return entries;
        }

        @Override public List<ContentFurnitureInstance> decode(ContentBlockInstance.Chunk chunk, JsonArray entries, boolean legacy) {
            List<ContentFurnitureInstance> records = new ArrayList<>();
            Set<UUID> ids = new HashSet<>();
            Set<BlockPosition> occupied = new HashSet<>();
            for (JsonElement raw : entries) {
                JsonObject entry = raw.getAsJsonObject();
                boolean stated = !legacy && entry.has(STATE_FIELD);
                Set<String> fields = new HashSet<>(entry.keySet());
                if (stated) fields.remove(STATE_FIELD);
                if (!fields.equals(RECORD_FIELDS)) throw new IllegalArgumentException("unexpected record fields");
                String status = entry.get("status").getAsString();
                if (!status.equals("pending") && !status.equals("committed") && !status.equals("removing"))
                    throw new IllegalArgumentException("unknown status");
                List<UUID> entities = new ArrayList<>();
                for (JsonElement entity : entry.getAsJsonArray("entities")) entities.add(UUID.fromString(entity.getAsString()));
                ContentFurnitureInstance record = new ContentFurnitureInstance(
                    UUID.fromString(entry.get("instanceId").getAsString()), entry.get("itemKey").getAsString(),
                    position(chunk, entry.getAsJsonObject("anchor")), exact(entry.get("orientation")),
                    entry.get("profileRevision").getAsString(), entry.get("stateRevision").getAsBigDecimal().longValueExact(),
                    entities, positions(chunk, entry.getAsJsonArray("cells")), positions(chunk, entry.getAsJsonArray("blocking")),
                    ContentFurnitureInstance.Status.valueOf(status.toUpperCase(Locale.ROOT)),
                    stated ? java.util.Optional.of(entry.get(STATE_FIELD).getAsString()) : java.util.Optional.empty());
                if (!record.chunk().equals(chunk)) throw new IllegalArgumentException("record outside its chunk");
                if (!ids.add(record.instanceId())) throw new IllegalArgumentException("duplicate instance");
                for (BlockPosition position : record.cells()) {
                    if (!occupied.add(position)) throw new IllegalArgumentException("a cell in two instances");
                }
                records.add(record);
            }
            return List.copyOf(records);
        }
    };

    private final FileContentJournal<ContentFurnitureInstance> journal;

    FileContentFurnitureJournal(Path root, AsyncExecutor durable, Logger logger) {
        this(root, durable, logger, () -> LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(25)));
    }

    FileContentFurnitureJournal(Path root, AsyncExecutor durable, Logger logger, Runnable drainPause) {
        journal = new FileContentJournal<>(root, durable, logger, drainPause, CODEC);
    }

    CompletableFuture<Index> start() {
        return journal.start().thenApply(index -> new Index(index.chunks(), index.quarantined()));
    }

    CompletableFuture<Loaded> load(ContentBlockInstance.Chunk chunk) {
        return journal.load(chunk).thenApply(loaded -> new Loaded(loaded.records(), loaded.quarantined()));
    }

    CompletableFuture<Void> retire() { return journal.retire(); }

    CompletableFuture<Void> write(ContentBlockInstance.Chunk chunk, List<ContentFurnitureInstance> records) {
        return journal.write(chunk, records);
    }

    Set<ContentBlockInstance.Chunk> failing() { return journal.failing(); }
    Map<String, String> diagnostics() { return journal.diagnostics(); }
    Path file(ContentBlockInstance.Chunk chunk) { return journal.file(chunk); }
    Path legacyBackup(ContentBlockInstance.Chunk chunk) { return journal.legacyBackup(chunk); }
    Path quarantineDirectory() { return journal.quarantineDirectory(); }
    void beforeWrite(Consumer<ContentBlockInstance.Chunk> hook) { journal.beforeWrite(hook); }

    CompletableFuture<Void> evidence(ContentBlockInstance.Chunk chunk, ContentFurnitureInstance record, Map<String, String> observed) {
        Map<String, String> seen = new LinkedHashMap<>(observed);
        String status = record.status().name().toLowerCase(Locale.ROOT);
        return journal.evidence(chunk, record.instanceId(), status, () -> {
            JsonObject body = journal.encode(chunk, List.of(record));
            body.addProperty("instanceId", record.instanceId().toString());
            body.addProperty("interrupted", status);
            JsonObject found = new JsonObject();
            seen.forEach(found::addProperty);
            body.add("observed", found);
            return body;
        });
    }

    DrainResult drainForShutdown(Duration timeout) {
        FileContentJournal.DrainResult result = journal.drainForShutdown(timeout);
        return new DrainResult(result.clean(), result.timedOut(), result.outstanding());
    }

    private static JsonArray cells(List<BlockPosition> positions) {
        JsonArray cells = new JsonArray();
        positions.forEach(position -> cells.add(cell(position)));
        return cells;
    }

    private static JsonObject cell(BlockPosition position) {
        JsonObject cell = new JsonObject();
        cell.addProperty("x", position.x());
        cell.addProperty("y", position.y());
        cell.addProperty("z", position.z());
        return cell;
    }

    private static List<BlockPosition> positions(ContentBlockInstance.Chunk chunk, JsonArray cells) {
        List<BlockPosition> positions = new ArrayList<>();
        for (JsonElement cell : cells) positions.add(position(chunk, cell.getAsJsonObject()));
        return positions;
    }

    private static BlockPosition position(ContentBlockInstance.Chunk chunk, JsonObject cell) {
        if (!cell.keySet().equals(Set.of("x", "y", "z"))) throw new IllegalArgumentException("unexpected cell fields");
        return new BlockPosition(chunk.worldId(), exact(cell.get("x")), exact(cell.get("y")), exact(cell.get("z")));
    }

    private static int exact(JsonElement value) {
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) throw new IllegalArgumentException("not a number");
        return value.getAsBigDecimal().intValueExact();
    }
}
