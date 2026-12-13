package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The furniture journal on disk: the custom block journal's pattern (async, ordered, atomic with a backup, quarantine of what it
 * cannot read, a newer schema left in place) for its own records. Disk work runs at once here, so every future the tests read
 * has already completed.
 */
final class FileContentFurnitureJournalTest {
    private static final Logger LOGGER = Logger.getLogger("furniture-journal-test");
    private static final AsyncExecutor NOW = Runnable::run;
    private final UUID world = UUID.randomUUID();
    private final ContentBlockInstance.Chunk chunk = new ContentBlockInstance.Chunk(world, 0, 0);

    @TempDir Path root;

    private ContentFurnitureInstance record(int x, int z, ContentFurnitureInstance.Status status) {
        BlockPosition anchor = new BlockPosition(world, x, 64, z);
        return new ContentFurnitureInstance(UUID.randomUUID(), "theatron:lightning_sword", anchor, 2, "a".repeat(64), 0,
            status == ContentFurnitureInstance.Status.PENDING ? List.of() : List.of(UUID.randomUUID(), UUID.randomUUID()),
            List.of(anchor, new BlockPosition(world, x + 1, 64, z)), List.of(anchor), status);
    }

    private FileContentFurnitureJournal journal() {
        FileContentFurnitureJournal journal = new FileContentFurnitureJournal(root, NOW, LOGGER, () -> {});
        journal.start().join();
        return journal;
    }

    @Test
    void writesTheNewestSnapshotWithABackupReadsItBackAndDeletesAnEmptyChunk() throws Exception {
        FileContentFurnitureJournal journal = journal();
        ContentFurnitureInstance first = record(1, 1, ContentFurnitureInstance.Status.PENDING);
        journal.write(chunk, List.of(first)).join();
        Path file = journal.file(chunk);
        JsonObject written = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        assertEquals(FileContentFurnitureJournal.SCHEMA_VERSION, written.get("schemaVersion").getAsInt());
        JsonObject entry = written.getAsJsonArray("records").get(0).getAsJsonObject();
        assertEquals(Set.of("instanceId", "itemKey", "anchor", "orientation", "profileRevision", "stateRevision", "entities", "cells",
            "blocking", "status"), entry.keySet());
        assertEquals("pending", entry.get("status").getAsString());
        String before = Files.readString(file);

        ContentFurnitureInstance committed = first.committed(List.of(UUID.randomUUID(), UUID.randomUUID()));
        ContentFurnitureInstance second = record(5, 5, ContentFurnitureInstance.Status.COMMITTED);
        journal.write(chunk, List.of(committed, second)).join();
        assertEquals(before, Files.readString(file.resolveSibling(file.getFileName() + ".bak")), "the replaced version is kept");
        FileContentFurnitureJournal.Loaded loaded = journal.load(chunk).join();
        assertNull(loaded.quarantined());
        assertEquals(Set.of(committed, second), Set.copyOf(loaded.records()));

        journal.write(chunk, List.of()).join();
        assertFalse(Files.exists(file));
        assertFalse(Files.exists(file.resolveSibling(file.getFileName() + ".bak")));
        journal.retire().join();
    }

    @Test
    void quarantinesAFileItCannotReadAndKeepsItQuarantinedAcrossRestarts() throws Exception {
        FileContentFurnitureJournal journal = journal();
        Path file = journal.file(chunk);
        Files.createDirectories(file.getParent());
        Files.writeString(file, "{not json");
        assertTrue(journal.load(chunk).join().quarantined().startsWith("quarantined: malformed"));
        assertFalse(Files.exists(file), "the evidence moved, never guessed at");
        assertTrue(Files.exists(file.resolveSibling(file.getFileName() + ".quarantined")));
        journal.retire().join();
        assertTrue(journal().start().join().quarantined().containsKey(chunk), "still quarantined at the next start");

        // A record outside its chunk, or two records sharing a cell, is not a file this version wrote.
        ContentBlockInstance.Chunk other = new ContentBlockInstance.Chunk(world, 1, 0);
        FileContentFurnitureJournal writer = new FileContentFurnitureJournal(root, NOW, LOGGER, () -> {});
        writer.start().join();
        ContentFurnitureInstance a = record(1, 1, ContentFurnitureInstance.Status.COMMITTED);
        writer.write(other, List.of(a)).join();
        assertTrue(writer.load(other).join().quarantined().startsWith("quarantined: invalid"), "a record outside its chunk");
        ContentBlockInstance.Chunk third = new ContentBlockInstance.Chunk(world, 2, 0);
        ContentFurnitureInstance left = new ContentFurnitureInstance(UUID.randomUUID(), "theatron:lightning_sword",
            new BlockPosition(world, 33, 64, 1), 0, "a".repeat(64), 0, List.of(UUID.randomUUID()),
            List.of(new BlockPosition(world, 33, 64, 1), new BlockPosition(world, 34, 64, 1)), List.of(), ContentFurnitureInstance.Status.COMMITTED);
        ContentFurnitureInstance right = new ContentFurnitureInstance(UUID.randomUUID(), "theatron:lightning_sword",
            new BlockPosition(world, 34, 64, 1), 0, "a".repeat(64), 0, List.of(UUID.randomUUID()),
            List.of(new BlockPosition(world, 34, 64, 1)), List.of(), ContentFurnitureInstance.Status.COMMITTED);
        writer.write(third, List.of(left, right)).join();
        assertTrue(writer.load(third).join().quarantined().startsWith("quarantined: invalid"), "a cell in two instances");
        writer.retire().join();
    }

    @Test
    void aStateIsWrittenWithItsRecordAndASchemaOneFileIsReadThenBackedUpOnceBeforeItsFirstRewrite() throws Exception {
        FileContentFurnitureJournal journal = journal();
        ContentFurnitureInstance plain = record(1, 1, ContentFurnitureInstance.Status.COMMITTED);
        ContentFurnitureInstance lamp = record(5, 5, ContentFurnitureInstance.Status.COMMITTED).changed("lamp:on").changed("lamp:off");
        journal.write(chunk, List.of(plain, lamp)).join();
        Path file = journal.file(chunk);
        JsonObject written = JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        assertEquals(2, written.get("schemaVersion").getAsInt());
        for (var entry : written.getAsJsonArray("records")) {
            JsonObject record = entry.getAsJsonObject();
            boolean stated = record.get("instanceId").getAsString().equals(lamp.instanceId().toString());
            assertEquals(stated, record.has("state"), "a state only where the instance has one");
            if (stated) {
                assertEquals("lamp:off", record.get("state").getAsString());
                assertEquals(2, record.get("stateRevision").getAsLong());
            }
        }
        assertEquals(Set.of(plain, lamp), Set.copyOf(journal.load(chunk).join().records()));
        journal.retire().join();

        // A schema 1 file (before states): read as it is, copied once before its first rewrite, the copy never replaced.
        ContentBlockInstance.Chunk old = new ContentBlockInstance.Chunk(world, 3, 3);
        ContentFurnitureInstance kept = record(49, 49, ContentFurnitureInstance.Status.COMMITTED);
        FileContentFurnitureJournal writer = journal();
        writer.write(old, List.of(kept)).join();
        Path oldFile = writer.file(old);
        JsonObject legacy = JsonParser.parseString(Files.readString(oldFile)).getAsJsonObject();
        legacy.addProperty("schemaVersion", 1);
        String schemaOne = legacy.toString();
        Files.writeString(oldFile, schemaOne);
        writer.retire().join();
        FileContentFurnitureJournal reader = journal();
        FileContentFurnitureJournal.Loaded loaded = reader.load(old).join();
        assertNull(loaded.quarantined());
        assertEquals(List.of(kept), loaded.records());
        assertTrue(loaded.records().get(0).state().isEmpty());
        assertFalse(Files.exists(reader.legacyBackup(old)), "reading changes nothing");
        ContentFurnitureInstance changed = kept.changed("lamp:on");
        reader.write(old, List.of(changed)).join();
        assertEquals(schemaOne, Files.readString(reader.legacyBackup(old)), "the schema 1 file as it was read, kept");
        assertEquals(2, JsonParser.parseString(Files.readString(oldFile)).getAsJsonObject().get("schemaVersion").getAsInt());
        reader.write(old, List.of(changed.changed("lamp:off"))).join();
        assertEquals(schemaOne, Files.readString(reader.legacyBackup(old)), "never replaced by a later rewrite");
        assertEquals(List.of(changed.changed("lamp:off")), reader.load(old).join().records());
        reader.write(old, List.of()).join();
        assertFalse(Files.exists(reader.legacyBackup(old)), "an empty chunk leaves no copy behind");
        reader.retire().join();

        // A schema 1 record never carries a state: such a file is not one this version or an earlier one wrote.
        ContentBlockInstance.Chunk forged = new ContentBlockInstance.Chunk(world, 4, 4);
        FileContentFurnitureJournal third = journal();
        third.write(forged, List.of(record(65, 65, ContentFurnitureInstance.Status.COMMITTED).changed("lamp:on"))).join();
        Path forgedFile = third.file(forged);
        JsonObject body = JsonParser.parseString(Files.readString(forgedFile)).getAsJsonObject();
        body.addProperty("schemaVersion", 1);
        Files.writeString(forgedFile, body.toString());
        assertTrue(third.load(forged).join().quarantined().startsWith("quarantined: invalid"));
        third.retire().join();
    }

    @Test
    void aNewerSchemaIsLeftInPlaceAndNeverWrittenOver() throws Exception {
        FileContentFurnitureJournal journal = journal();
        Path file = journal.file(chunk);
        Files.createDirectories(file.getParent());
        String newer = "{\"schemaVersion\":3,\"worldId\":\"" + world + "\",\"chunkX\":0,\"chunkZ\":0,\"records\":[],\"future\":true}";
        Files.writeString(file, newer);
        assertTrue(journal.load(chunk).join().quarantined().contains("newer than 2; left in place"));
        assertTrue(journal.write(chunk, List.of(record(1, 1, ContentFurnitureInstance.Status.COMMITTED))).isCompletedExceptionally());
        assertEquals(newer, Files.readString(file), "never written over");
        assertTrue(journal.failing().contains(chunk));
        journal.retire().join();
    }

    @Test
    void anInterruptedTemporaryWriteIsKeptAsEvidenceAndTheFileItReplacedStands() throws Exception {
        FileContentFurnitureJournal first = journal();
        ContentFurnitureInstance kept = record(1, 1, ContentFurnitureInstance.Status.COMMITTED);
        first.write(chunk, List.of(kept)).join();
        first.retire().join();
        Path file = first.file(chunk);
        Files.writeString(file.resolveSibling(file.getFileName() + ".tmp"), "{\"half\":");

        FileContentFurnitureJournal second = new FileContentFurnitureJournal(root, NOW, LOGGER, () -> {});
        FileContentFurnitureJournal.Index index = second.start().join();
        assertEquals(Set.of(chunk), index.chunks());
        assertFalse(Files.exists(file.resolveSibling(file.getFileName() + ".tmp")));
        try (var evidence = Files.list(root.resolve("quarantine"))) {
            assertTrue(evidence.anyMatch(path -> path.getFileName().toString().endsWith(".interrupted-write")));
        }
        assertEquals(List.of(kept), second.load(chunk).join().records());
        second.retire().join();
    }
}
