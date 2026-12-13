package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.world.BlockPosition;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The block journal's own ordering: one journal per directory across a module reload, a newer snapshot queued while an
 * older one's attempt fails, and reads queued between writes. Disk work is a queue the test drives; nothing is waited on.
 */
final class FileContentBlockJournalTest {
    private static final Logger LOGGER = Logger.getLogger("file-content-block-journal-test");
    private static final UUID WORLD = UUID.randomUUID();
    private static final ContentBlockInstance.Chunk CHUNK = new ContentBlockInstance.Chunk(WORLD, 0, 0);

    @TempDir Path root;

    @Test
    void aJournalStartingOnADirectoryWaitsUntilTheOneBeforeItHasFinished() {
        QueuedExecutor oldIo = new QueuedExecutor();
        QueuedExecutor newIo = new QueuedExecutor();
        FileContentBlockJournal old = new FileContentBlockJournal(root, oldIo, LOGGER, () -> {});
        old.start();
        oldIo.runAll();
        CompletableFuture<Void> committed = old.write(CHUNK, List.of(record(2)));

        // A module reload: the new journal starts while the old one still has a write queued.
        FileContentBlockJournal fresh = new FileContentBlockJournal(root, newIo, LOGGER, () -> {});
        CompletableFuture<FileContentBlockJournal.Index> index = fresh.start();
        newIo.runAll();
        assertFalse(index.isDone(), "listing waits for the old journal's queued write");
        assertTrue(old.write(CHUNK, List.of()).isCompletedExceptionally(), "the old journal accepts no more writes");
        assertTrue(old.load(CHUNK).isCompletedExceptionally(), "nor reads");

        oldIo.runAll();
        assertTrue(committed.isDone() && !committed.isCompletedExceptionally());
        newIo.runAll();
        assertTrue(index.isDone());
        assertEquals(Set.of(CHUNK), index.join().chunks(), "the new journal sees what the old one wrote");
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = fresh.load(CHUNK);
        newIo.runAll();
        assertEquals(1, loaded.join().records().size());
    }

    @Test
    void aNewerSnapshotQueuedDuringAFailedAttemptLandsForBoth() {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        List<CompletableFuture<Void>> newer = new ArrayList<>();
        boolean[] failedOnce = {false};
        journal.beforeWrite(chunk -> {
            if (failedOnce[0]) return;
            failedOnce[0] = true;
            newer.add(journal.write(CHUNK, List.of(record(2), record(3))));
            throw new IllegalStateException("disk busy");
        });

        CompletableFuture<Void> older = journal.write(CHUNK, List.of(record(2)));
        io.runAll();

        assertTrue(older.isDone() && !older.isCompletedExceptionally(), "the newer snapshot's write lands the older one's records");
        assertTrue(newer.get(0).isDone() && !newer.get(0).isCompletedExceptionally());
        assertTrue(journal.failing().isEmpty());
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        assertEquals(2, loaded.join().records().size());
    }

    @Test
    void aReadQueuedBetweenWritesSeesEveryWriteQueuedBeforeItAndNoneAfter() {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();

        journal.write(CHUNK, List.of(record(2)));
        CompletableFuture<FileContentBlockJournal.Loaded> between = journal.load(CHUNK);
        journal.write(CHUNK, List.of(record(2), record(3)));
        io.runAll();
        // The second write superseded the first before either reached disk: the read, queued after it, sees the newer one.
        assertEquals(2, between.join().records().size());

        CompletableFuture<FileContentBlockJournal.Loaded> before = journal.load(CHUNK);
        journal.write(CHUNK, List.of(record(2), record(3), record(4)));
        io.runAll();
        assertEquals(2, before.join().records().size(), "a write queued after a read is not seen by it");
    }

    @Test
    void aSchemaOneFileIsReadWithoutStatesOrLightAndBackedUpOnceBeforeItsFirstRewrite() throws Exception {
        Path file = root.resolve("journal").resolve(WORLD.toString()).resolve("0_0.json");
        java.nio.file.Files.createDirectories(file.getParent());
        String legacy = "{\"chunkX\":0,\"chunkZ\":0,\"records\":[{\"fingerprint\":\"minecraft:stone\",\"instanceId\":\""
            + UUID.randomUUID() + "\",\"itemKey\":\"theatron:marble\",\"profileRevision\":\"" + "c".repeat(64) + "\",\"root\":"
            + "{\"x\":2,\"y\":64,\"z\":2},\"stateRevision\":0,\"status\":\"committed\",\"x\":2,\"y\":64,\"z\":2}],\"schemaVersion\":1,"
            + "\"worldId\":\"" + WORLD + "\"}";
        java.nio.file.Files.writeString(file, legacy);
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        ContentBlockInstance read = loaded.join().records().get(0);
        assertEquals(java.util.Optional.empty(), read.state());
        assertEquals(ContentBlockInstance.Light.NONE, read.light());
        assertFalse(java.nio.file.Files.exists(journal.legacyBackup(CHUNK)), "reading changes nothing");

        journal.write(CHUNK, List.of(read, record(3)));
        io.runAll();
        assertEquals(legacy, java.nio.file.Files.readString(journal.legacyBackup(CHUNK)), "the schema 1 file, as it was read");
        var rewritten = com.google.gson.JsonParser.parseString(java.nio.file.Files.readString(file)).getAsJsonObject();
        assertEquals(FileContentBlockJournal.SCHEMA_VERSION, rewritten.get("schemaVersion").getAsInt());
        var entry = rewritten.getAsJsonArray("records").get(0).getAsJsonObject();
        assertTrue(entry.get("state").isJsonNull());
        assertEquals(0, entry.getAsJsonObject("light").getAsJsonArray("cells").size());
        // Later rewrites keep the backup as it is; the listing never takes it for a chunk.
        journal.write(CHUNK, List.of(read));
        io.runAll();
        assertEquals(legacy, java.nio.file.Files.readString(journal.legacyBackup(CHUNK)));
        journal.retire();
        io.runAll();
        FileContentBlockJournal next = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        CompletableFuture<FileContentBlockJournal.Index> index = next.start();
        io.runAll();
        assertEquals(Set.of(CHUNK), index.join().chunks());
        assertTrue(index.join().quarantined().isEmpty());
    }

    @Test
    void schemaTwoKeepsTheStateTheLightCellsAndAChangingRecord() {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        BlockPosition position = new BlockPosition(WORLD, 2, 64, 2);
        ContentBlockInstance changing = new ContentBlockInstance(UUID.randomUUID(), position, position, "theatron:marble", "c".repeat(64), 3,
            "minecraft:stone", ContentBlockInstance.Status.CHANGING, java.util.Optional.of("on"),
            new ContentBlockInstance.Light(12, List.of(new BlockPosition(WORLD, 2, 65, 2), new BlockPosition(WORLD, 3, 64, 2))));
        journal.write(CHUNK, List.of(changing));
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        assertEquals(List.of(changing), loaded.join().records());
    }

    @Test
    void aLightCellThatIsNoFaceNeighbourInTheSameChunkIsNoRecord() {
        BlockPosition position = new BlockPosition(WORLD, 15, 64, 2);
        for (BlockPosition cell : List.of(new BlockPosition(WORLD, 16, 64, 2), new BlockPosition(WORLD, 15, 66, 2),
            new BlockPosition(WORLD, 14, 65, 2), position, new BlockPosition(UUID.randomUUID(), 15, 65, 2))) {
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> new ContentBlockInstance(UUID.randomUUID(),
                position, position, "theatron:marble", "c".repeat(64), 0, "minecraft:stone", ContentBlockInstance.Status.COMMITTED,
                java.util.Optional.empty(), new ContentBlockInstance.Light(4, List.of(cell))), cell.toString());
        }
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> new ContentBlockInstance.Light(16, List.of()));
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> new ContentBlockInstance(UUID.randomUUID(),
            position, position, "theatron:marble", "c".repeat(64), 0, "minecraft:stone", ContentBlockInstance.Status.COMMITTED,
            java.util.Optional.of("On"), ContentBlockInstance.Light.NONE));
    }

    /**
     * Merge of Tickets 08 and 10: a schema 1 file holding a door's two records and a double slab is read as those instances
     * (one instance id and root for the door's halves, two units for the slab), without a state or light, backed up once and
     * rewritten as schema 2.
     */
    @Test
    void schemaOneDoorAndDoubleSlabRecordsAreReadAsTheirInstancesAndMigratedOnce() throws Exception {
        Path file = root.resolve("journal").resolve(WORLD.toString()).resolve("0_0.json");
        java.nio.file.Files.createDirectories(file.getParent());
        UUID door = UUID.randomUUID();
        BlockPosition lower = at(2, 64, 2);
        BlockPosition upper = at(2, 65, 2);
        BlockPosition slab = at(5, 64, 5);
        String legacy = "{\"chunkX\":0,\"chunkZ\":0,\"records\":["
            + json(door, lower, lower, DOOR_LOWER, null) + "," + json(door, upper, lower, DOOR_UPPER, null) + ","
            + json(UUID.randomUUID(), slab, slab, "minecraft:oak_slab[type=double]", null)
            + "],\"schemaVersion\":1,\"worldId\":\"" + WORLD + "\"}";
        java.nio.file.Files.writeString(file, legacy);
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        List<ContentBlockInstance> read = loaded.join().records();
        assertEquals(3, read.size());
        ContentBlockInstance rootRecord = find(read, lower);
        ContentBlockInstance top = find(read, upper);
        ContentBlockInstance doubled = find(read, slab);
        assertEquals(door, top.instanceId());
        assertEquals(lower, top.root());
        assertEquals(List.of(lower, upper), ContentBlockDoorSlabShapes.cells(top));
        assertEquals(List.of(lower, upper), ContentBlockDoorSlabShapes.cells(rootRecord));
        assertEquals(2, ContentBlockDoorSlabShapes.units(doubled));
        for (ContentBlockInstance record : read) {
            assertEquals(java.util.Optional.empty(), record.state());
            assertEquals(ContentBlockInstance.Light.NONE, record.light());
        }

        journal.write(CHUNK, read);
        io.runAll();
        assertEquals(legacy, java.nio.file.Files.readString(journal.legacyBackup(CHUNK)));
        var rewritten = com.google.gson.JsonParser.parseString(java.nio.file.Files.readString(file)).getAsJsonObject();
        assertEquals(FileContentBlockJournal.SCHEMA_VERSION, rewritten.get("schemaVersion").getAsInt());
        for (var entry : rewritten.getAsJsonArray("records")) {
            assertTrue(entry.getAsJsonObject().get("state").isJsonNull());
            assertEquals(0, entry.getAsJsonObject().getAsJsonObject("light").getAsJsonArray("cells").size());
        }
        journal.retire();
        io.runAll();
        FileContentBlockJournal next = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        next.start();
        io.runAll();
        CompletableFuture<FileContentBlockJournal.Loaded> again = next.load(CHUNK);
        io.runAll();
        assertEquals(Set.copyOf(read), Set.copyOf(again.join().records()));
    }

    /**
     * Schema 2 with Ticket 08's shapes: a door's state and state revision on both records, its light once, on the root's
     * record, with cells beside either half; a double slab's state and light, a changing record included.
     */
    @Test
    void schemaTwoKeepsADoorsStateOnBothRecordsItsLightOnceOnTheRootAndADoubleSlabsLight() {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        UUID door = UUID.randomUUID();
        BlockPosition lower = at(2, 64, 2);
        BlockPosition upper = at(2, 65, 2);
        BlockPosition slab = at(5, 64, 5);
        // North of the lower half, east of the upper one, above the upper one.
        var rootRecord = new ContentBlockInstance(door, lower, lower, "theatron:oak_gate", "c".repeat(64), 3, DOOR_LOWER,
            ContentBlockInstance.Status.COMMITTED, java.util.Optional.of("on"),
            new ContentBlockInstance.Light(12, List.of(at(2, 64, 1), at(3, 65, 2), at(2, 66, 2))));
        var top = new ContentBlockInstance(door, upper, lower, "theatron:oak_gate", "c".repeat(64), 3, DOOR_UPPER,
            ContentBlockInstance.Status.COMMITTED, java.util.Optional.of("on"), ContentBlockInstance.Light.NONE);
        var doubled = new ContentBlockInstance(UUID.randomUUID(), slab, slab, "theatron:marble_slab", "c".repeat(64), 2,
            "minecraft:oak_slab[type=double]", ContentBlockInstance.Status.CHANGING, java.util.Optional.of("dark"),
            new ContentBlockInstance.Light(10, List.of(at(5, 65, 5), at(4, 64, 5))));
        journal.write(CHUNK, List.of(rootRecord, top, doubled));
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        assertEquals(Set.of(rootRecord, top, doubled), Set.copyOf(loaded.join().records()));
    }

    /**
     * The one light of a multi-cell instance is listed once, on its root's record, each cell beside one of its cells and never
     * one of them; a file that says otherwise is no journal this version wrote, and is quarantined rather than read.
     */
    @Test
    void onlyADoorsRootListsItsLightEachCellBesideAHalfAndAFileSayingOtherwiseIsQuarantined() throws Exception {
        BlockPosition lower = at(2, 64, 2);
        BlockPosition upper = at(2, 65, 2);
        org.junit.jupiter.api.Assertions.assertDoesNotThrow(() -> door(lower, lower, DOOR_LOWER, List.of(at(2, 66, 2))),
            "beside the upper half: the instance's, listed on its root");
        for (List<BlockPosition> refused : List.of(List.of(upper), List.of(at(2, 67, 2)), List.of(at(3, 66, 2)))) {
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> door(lower, lower, DOOR_LOWER, refused),
                refused.toString());
        }
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> door(upper, lower, DOOR_UPPER,
            List.of(at(2, 66, 2))), "never on the upper half's record");
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> new ContentBlockInstance(UUID.randomUUID(),
            lower, lower, "theatron:marble", "c".repeat(64), 0, "minecraft:stone", ContentBlockInstance.Status.COMMITTED,
            java.util.Optional.empty(), new ContentBlockInstance.Light(4, List.of(at(2, 66, 2)))), "a single cell's light is beside it");

        Path file = root.resolve("journal").resolve(WORLD.toString()).resolve("0_0.json");
        java.nio.file.Files.createDirectories(file.getParent());
        UUID id = UUID.randomUUID();
        java.nio.file.Files.writeString(file, "{\"chunkX\":0,\"chunkZ\":0,\"records\":[" + json(id, lower, lower, DOOR_LOWER, List.of())
            + "," + json(id, upper, lower, DOOR_UPPER, List.of(at(2, 66, 2))) + "],\"schemaVersion\":2,\"worldId\":\"" + WORLD + "\"}");
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        assertTrue(loaded.join().records().isEmpty());
        String reason = loaded.join().quarantined();
        assertTrue(reason != null && reason.contains("invalid-only-an-instance-s-root-record-lists-its-light"), reason);
    }

    /**
     * Ticket 12: a journal the schema 1 plugin wrote (a fixture checked into the test resources: a full block, a door's two
     * records, a double slab and an interrupted removal) migrates to schema 2. Its copy is taken before anything rewrites the
     * file: a rewrite that fails after it leaves the schema 1 file exactly as it was, beside the copy. The copy is kept while the
     * chunk has records, never replaced by a later write, and goes with the chunk's own files once nothing is left there.
     */
    @Test
    void aSchemaOneFixtureMigratesAfterItsBackupIsTakenFirstAndTheBackupLivesAsLongAsItsChunk() throws Exception {
        UUID world = UUID.fromString("5d8f3a52-0c1e-4b6a-9f3e-2b7c4e1a9d60");
        ContentBlockInstance.Chunk chunk = new ContentBlockInstance.Chunk(world, 0, 0);
        String fixture;
        try (var input = FileContentBlockJournalTest.class.getResourceAsStream("/block-journal/schema-1/0_0.json")) {
            fixture = new String(java.util.Objects.requireNonNull(input, "the schema 1 fixture").readAllBytes(), StandardCharsets.UTF_8);
        }
        Path file = root.resolve("journal").resolve(world.toString()).resolve("0_0.json");
        Files.createDirectories(file.getParent());
        Files.writeString(file, fixture);
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        CompletableFuture<FileContentBlockJournal.Index> index = journal.start();
        io.runAll();
        assertEquals(Set.of(chunk), index.join().chunks());
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(chunk);
        io.runAll();
        assertNull(loaded.join().quarantined());
        List<ContentBlockInstance> read = loaded.join().records();
        BlockPosition marble = new BlockPosition(world, 2, 64, 2);
        BlockPosition lower = new BlockPosition(world, 5, 64, 5);
        BlockPosition upper = new BlockPosition(world, 5, 65, 5);
        BlockPosition slab = new BlockPosition(world, 9, 64, 9);
        BlockPosition removing = new BlockPosition(world, 12, 64, 12);
        Map<BlockPosition, ContentBlockInstance.Status> statuses = new java.util.HashMap<>();
        for (ContentBlockInstance record : read) {
            statuses.put(record.position(), record.status());
            assertEquals(java.util.Optional.empty(), record.state(), "schema 1 knew no state");
            assertEquals(ContentBlockInstance.Light.NONE, record.light(), "nor light");
        }
        assertEquals(Map.of(marble, ContentBlockInstance.Status.COMMITTED, lower, ContentBlockInstance.Status.COMMITTED,
            upper, ContentBlockInstance.Status.COMMITTED, slab, ContentBlockInstance.Status.COMMITTED,
            removing, ContentBlockInstance.Status.REMOVING), statuses, "the interrupted removal stays what it was: evidence");
        assertEquals(List.of(lower, upper), ContentBlockDoorSlabShapes.cells(find(read, upper)), "the door is one instance");
        assertEquals(2, ContentBlockDoorSlabShapes.units(find(read, slab)));
        assertFalse(Files.exists(journal.legacyBackup(chunk)), "reading changes nothing");
        assertEquals(fixture, Files.readString(file));

        // The rewrite fails once the copy is taken: the schema 1 file is never replaced before it, and stays as it was.
        Path temporary = file.resolveSibling("0_0.json.tmp");
        Files.createDirectories(temporary);
        CompletableFuture<Void> failed = journal.write(chunk, read);
        io.runAll();
        assertTrue(failed.isCompletedExceptionally());
        assertEquals(fixture, Files.readString(journal.legacyBackup(chunk)), "the copy is taken first");
        assertEquals(fixture, Files.readString(file), "the file is untouched");
        Files.delete(temporary);

        CompletableFuture<Void> migrated = journal.write(chunk, read);
        io.runAll();
        assertTrue(migrated.isDone() && !migrated.isCompletedExceptionally());
        var rewritten = com.google.gson.JsonParser.parseString(Files.readString(file)).getAsJsonObject();
        assertEquals(FileContentBlockJournal.SCHEMA_VERSION, rewritten.get("schemaVersion").getAsInt());
        assertEquals(5, rewritten.getAsJsonArray("records").size());
        for (var entry : rewritten.getAsJsonArray("records")) {
            assertTrue(entry.getAsJsonObject().get("state").isJsonNull());
            assertEquals(0, entry.getAsJsonObject().getAsJsonObject("light").getAsJsonArray("cells").size());
        }
        assertEquals(fixture, Files.readString(journal.legacyBackup(chunk)));
        journal.retire();
        io.runAll();

        // After a restart schema 2 reads the same records back, and the copy is never listed as a chunk.
        FileContentBlockJournal next = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        CompletableFuture<FileContentBlockJournal.Index> again = next.start();
        io.runAll();
        assertEquals(Set.of(chunk), again.join().chunks());
        assertTrue(again.join().quarantined().isEmpty());
        CompletableFuture<FileContentBlockJournal.Loaded> reread = next.load(chunk);
        io.runAll();
        assertEquals(Set.copyOf(read), Set.copyOf(reread.join().records()));
        // Later writes keep the copy exactly as it is...
        next.write(chunk, read.stream().filter(record -> !record.position().equals(removing)).toList());
        io.runAll();
        assertEquals(fixture, Files.readString(next.legacyBackup(chunk)));
        // ...and it goes with the chunk's own files once nothing is left there: disk follows real instances.
        next.write(chunk, List.of());
        io.runAll();
        assertFalse(Files.exists(file));
        assertFalse(Files.exists(file.resolveSibling("0_0.json.bak")));
        assertFalse(Files.exists(next.legacyBackup(chunk)));
        next.retire();
        io.runAll();
    }

    /**
     * Ticket 12 confirms Ticket 01's rule: a file of a schema this version does not know is refused, reported and left exactly
     * where it is, across restarts, with no sentinel and nothing moved; a write queued for its chunk (an empty one included) never
     * replaces or deletes it.
     */
    @Test
    void aFileOfAnUnknownFutureSchemaIsRefusedLeftExactlyWhereItIsAndNeverWrittenOver() throws Exception {
        Path file = root.resolve("journal").resolve(WORLD.toString()).resolve("0_0.json");
        Files.createDirectories(file.getParent());
        String future = "{\"schemaVersion\":3,\"worldId\":\"" + WORLD + "\",\"records\":[{\"shape\":\"anything\"}]}";
        Files.writeString(file, future);
        for (int start = 0; start < 2; start++) {
            QueuedExecutor io = new QueuedExecutor();
            FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
            CompletableFuture<FileContentBlockJournal.Index> index = journal.start();
            io.runAll();
            assertEquals(Set.of(CHUNK), index.join().chunks(), "listed like any chunk: no sentinel is ever made for it");
            CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
            io.runAll();
            assertTrue(loaded.join().records().isEmpty());
            assertEquals("written by schema version 3, newer than 2; left in place", loaded.join().quarantined());
            CompletableFuture<Void> write = journal.write(CHUNK, List.of(record(2)));
            CompletableFuture<Void> empty = journal.write(CHUNK, List.of());
            io.runAll();
            assertTrue(write.isCompletedExceptionally() && empty.isCompletedExceptionally(), "nothing is written over it");
            assertEquals(future, Files.readString(file));
            assertFalse(Files.exists(file.resolveSibling("0_0.json.quarantined")));
            assertFalse(Files.exists(file.resolveSibling("0_0.json.bak")));
            assertFalse(Files.exists(root.resolve("quarantine")), "nothing is moved");
            journal.retire();
            io.runAll();
        }
    }

    /** Ticket 12's retention: a schema 1 copy beside a chunk file that turns out unreadable goes with the rest of its evidence. */
    @Test
    void aQuarantinedChunkTakesItsSchemaOneCopyAlongAsEvidence() throws Exception {
        Path file = root.resolve("journal").resolve(WORLD.toString()).resolve("0_0.json");
        Files.createDirectories(file.getParent());
        Files.writeString(file, "{not json");
        Files.writeString(file.resolveSibling("0_0.json.schema-1.bak"), "the schema 1 copy");
        QueuedExecutor io = new QueuedExecutor();
        FileContentBlockJournal journal = new FileContentBlockJournal(root, io, LOGGER, () -> {});
        journal.start();
        io.runAll();
        CompletableFuture<FileContentBlockJournal.Loaded> loaded = journal.load(CHUNK);
        io.runAll();
        assertEquals("quarantined: malformed", loaded.join().quarantined());
        assertFalse(Files.exists(journal.legacyBackup(CHUNK)));
        assertTrue(Files.exists(file.resolveSibling("0_0.json.quarantined")));
        Path moved = root.resolve("quarantine").resolve(WORLD + "_0_0.json.schema-1.bak.malformed");
        assertEquals("the schema 1 copy", Files.readString(moved));
        journal.retire();
        io.runAll();
    }

    private static final String DOOR_LOWER = "minecraft:oak_door[facing=north,half=lower,hinge=left]";
    private static final String DOOR_UPPER = "minecraft:oak_door[facing=north,half=upper,hinge=left]";

    private static BlockPosition at(int x, int y, int z) { return new BlockPosition(WORLD, x, y, z); }

    private static ContentBlockInstance door(BlockPosition position, BlockPosition root, String fingerprint, List<BlockPosition> light) {
        return new ContentBlockInstance(UUID.randomUUID(), position, root, "theatron:oak_gate", "c".repeat(64), 0, fingerprint,
            ContentBlockInstance.Status.COMMITTED, java.util.Optional.of("on"), new ContentBlockInstance.Light(4, light));
    }

    private static ContentBlockInstance find(List<ContentBlockInstance> records, BlockPosition position) {
        return records.stream().filter(record -> record.position().equals(position)).findFirst().orElseThrow();
    }

    /** One committed record as a journal file spells it: schema 1 without {@code light} (null), schema 2 with its light cells. */
    private static String json(UUID id, BlockPosition at, BlockPosition root, String fingerprint, List<BlockPosition> light) {
        StringBuilder text = new StringBuilder("{\"fingerprint\":\"" + fingerprint + "\",\"instanceId\":\"" + id
            + "\",\"itemKey\":\"theatron:oak_gate\",");
        if (light != null) {
            text.append("\"light\":{\"cells\":[");
            for (int index = 0; index < light.size(); index++) {
                BlockPosition cell = light.get(index);
                text.append(index == 0 ? "" : ",").append("{\"x\":").append(cell.x()).append(",\"y\":").append(cell.y())
                    .append(",\"z\":").append(cell.z()).append("}");
            }
            text.append("],\"level\":4},");
        }
        text.append("\"profileRevision\":\"").append("c".repeat(64)).append("\",\"root\":{\"x\":").append(root.x()).append(",\"y\":")
            .append(root.y()).append(",\"z\":").append(root.z()).append("},");
        if (light != null) text.append("\"state\":\"on\",");
        return text.append("\"stateRevision\":0,\"status\":\"committed\",\"x\":").append(at.x()).append(",\"y\":").append(at.y())
            .append(",\"z\":").append(at.z()).append("}").toString();
    }

    private static ContentBlockInstance record(int x) {
        BlockPosition position = new BlockPosition(WORLD, x, 64, 2);
        return new ContentBlockInstance(UUID.randomUUID(), position, position, "theatron:marble", "c".repeat(64), 0,
            "minecraft:stone", ContentBlockInstance.Status.COMMITTED);
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }
}
