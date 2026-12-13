package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import org.bukkit.Material;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIf;
import org.junit.jupiter.api.io.TempDir;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

@DisabledIf("com.apeyron.theatron.module.content.MockBukkitGaps#itemSerialization")
final class FileContentBackpackStateStoreTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void loadsOnlyCanonicalRecordsAndQuarantinesInvalidCanonicalState(@TempDir Path root) throws Exception {
        Files.createDirectories(root.resolve("records"));
        UUID id = UUID.randomUUID();
        write(root.resolve("records").resolve(id + ".yml"), "theatron:pack", Material.EMERALD);
        Files.writeString(root.resolve("records/not-a-uuid.yml"), "items: []\n");
        Files.writeString(root.resolve(id + ".yml"), "items: []\n");
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        assertThrows(ContentBackpackStoreUnavailable.class, () -> store.load(id));
        io.runAll();
        assertEquals(Material.EMERALD, store.load(id).contents()[0].getType());
        assertTrue(Files.exists(root.resolve(id + ".yml")));
        assertTrue(store.diagnostics().values().contains("invalid-record-filename"));
        try (var files = Files.list(root.resolve("quarantine"))) { assertEquals(1, files.count()); }
    }

    @Test
    void everySaveAdvancesTheRevisionAndTheRevisionSurvivesARestart(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();

        long first = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});
        assertEquals(1L, first, "the first write advances the record off its initial revision");
        assertEquals(1L, store.load(id).revision(), "and the revision is visible to the caller");
        long second = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.DIRT, 1)});
        assertEquals(2L, second);
        io.runAll();

        // Without persisting the revision, a restart would hand the next close a revision an earlier
        // record already used, and a stale copy's fencing token would look current again.
        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        assertEquals(2L, restarted.load(id).revision(), "the revision survives a restart");
        assertEquals(3L, restarted.save(id, "theatron:pack", new ItemStack[0]), "and counting resumes past it");
    }

    @Test
    void coalescesWritesOffThreadWithoutLettingAnOlderSnapshotWin(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();

        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 7)});
        assertFalse(Files.exists(root.resolve("records").resolve(id + ".yml")));
        io.runAll();

        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        ContentBackpackStateStore.BackpackState restored = restarted.load(id);
        assertNotNull(restored, () -> restarted.diagnostics() + "\n" + read(root.resolve("quarantine")));
        assertEquals(7, restored.contents()[0].getAmount());
    }

    @Test
    void retainsAFailedWriteForADataSafeRetry(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        Files.delete(root.resolve("records"));
        Files.writeString(root.resolve("records"), "temporarily unavailable");
        UUID id = UUID.randomUUID();

        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.GOLD_INGOT, 2)});
        io.runNext();
        assertTrue(store.diagnostics().get(id.toString()).startsWith("write failed:"));

        Files.delete(root.resolve("records"));
        Files.createDirectory(root.resolve("records"));
        // Sprint 132 Ticket 08: once its retries are spent, the container refuses a new session —
        // anything admitted would join a snapshot that exists only in memory — but the refused load
        // still schedules the retry that makes the retained snapshot durable.
        ContentBackpackStoreUnavailable refused =
            assertThrows(ContentBackpackStoreUnavailable.class, () -> store.load(id));
        assertEquals(ContentBackpackStoreUnavailable.Reason.FAILING, refused.reason());
        io.runAll();
        assertFalse(store.diagnostics().containsKey(id.toString()));
        assertTrue(Files.isRegularFile(root.resolve("records").resolve(id + ".yml")));
        assertEquals(2, store.load(id).contents()[0].getAmount(),
            "the retained snapshot is what landed, and the container is usable again");
    }

    @Test
    void retriesTransientWriteFailureWithoutFurtherPlayerActivity(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        AtomicBoolean repaired = new AtomicBoolean();
        FileContentBackpackStateStore store = new FileContentBackpackStateStore(
            root, io, Logger.getLogger("backpack-store-test"), () -> {
                if (!repaired.compareAndSet(false, true)) return;
                try {
                    Files.delete(root.resolve("records"));
                    Files.createDirectory(root.resolve("records"));
                } catch (Exception failure) {
                    throw new AssertionError(failure);
                }
            });
        store.start();
        io.runAll();
        Files.delete(root.resolve("records"));
        Files.writeString(root.resolve("records"), "temporarily unavailable");
        UUID id = UUID.randomUUID();

        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.GOLD_INGOT, 2)});
        io.runAll();

        assertTrue(repaired.get());
        assertFalse(store.diagnostics().containsKey(id.toString()));
        assertTrue(Files.isRegularFile(root.resolve("records").resolve(id + ".yml")));
    }

    @Test
    void acceptedWritesSurviveModuleContextRevocation(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.BOOK, 4)});

        FileContentBackpackStateStore.DrainResult drain = store.drainForShutdown(java.time.Duration.ZERO);
        assertFalse(drain.clean(), "a drain that does not wait still reports the write it did not see land");
        assertEquals(java.util.Set.of(id), drain.outstanding());
        assertFalse(Files.exists(root.resolve("records").resolve(id + ".yml")));
        io.runAll();

        assertTrue(Files.isRegularFile(root.resolve("records").resolve(id + ".yml")),
            "and the admitted write still lands on durable I/O afterwards");
        assertThrows(IllegalStateException.class,
            () -> store.save(id, "theatron:pack", new ItemStack[0]));
    }

    @Test
    void aRecordQuarantinedAtLoadRefusesInsteadOfOpeningEmpty(@TempDir Path root) throws Exception {
        Files.createDirectories(root.resolve("records"));
        UUID id = UUID.randomUUID();
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("schema-version", 99);
        yaml.set("item-key", "theatron:pack");
        yaml.save(root.resolve("records").resolve(id + ".yml").toFile());
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();

        assertThrows(ContentBackpackConflict.class, () -> store.load(id),
            "null means never written, and the container would open empty");
        assertThrows(ContentBackpackConflict.class,
            () -> store.save(id, "theatron:pack", new ItemStack[0]),
            "and no close may write a fresh record over the evidence");
        io.runAll();
        assertFalse(Files.exists(root.resolve("records").resolve(id + ".yml")));
    }

    @Test
    void aStoreThatFailedToStartSaysSoRatherThanStillStarting(@TempDir Path root) throws Exception {
        Files.writeString(root.resolve("records"), "a file where the directory belongs");
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        ContentBackpackStoreUnavailable starting =
            assertThrows(ContentBackpackStoreUnavailable.class, () -> store.load(UUID.randomUUID()));
        assertEquals(ContentBackpackStoreUnavailable.Reason.STARTING, starting.reason());

        io.runAll();
        ContentBackpackStoreUnavailable failed =
            assertThrows(ContentBackpackStoreUnavailable.class, () -> store.load(UUID.randomUUID()));
        assertEquals(ContentBackpackStoreUnavailable.Reason.FAILED, failed.reason(),
            "a store that will never become ready must not tell players to try again shortly");
    }

    @Test
    void aRecordNamingAnotherContainerOrHoldingTooManySlotsIsWithdrawn(@TempDir Path root) throws Exception {
        Path records = Files.createDirectories(root.resolve("records"));
        UUID misnamed = UUID.randomUUID();
        YamlConfiguration foreign = new YamlConfiguration();
        foreign.set("schema-version", 1);
        foreign.set("container-id", UUID.randomUUID().toString());
        foreign.set("item-key", "theatron:pack");
        foreign.set("items", java.util.List.of());
        foreign.save(records.resolve(misnamed + ".yml").toFile());
        UUID oversized = UUID.randomUUID();
        YamlConfiguration crowded = new YamlConfiguration();
        crowded.set("schema-version", 1);
        crowded.set("item-key", "theatron:pack");
        crowded.set("items", java.util.Collections.nCopies(55, new ItemStack(Material.STONE)));
        crowded.save(records.resolve(oversized + ".yml").toFile());
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();

        assertThrows(ContentBackpackConflict.class, () -> store.load(misnamed));
        assertThrows(ContentBackpackConflict.class, () -> store.load(oversized),
            "more slots than any capacity can grant is not a record this store wrote");
    }

    @Test
    void quarantiningTheSameFileTwiceKeepsEveryCopy(@TempDir Path root) throws Exception {
        Path records = Files.createDirectories(root.resolve("records"));
        UUID id = UUID.randomUUID();
        for (int round = 0; round < 2; round++) {
            YamlConfiguration yaml = new YamlConfiguration();
            yaml.set("schema-version", 2);
            yaml.set("item-key", "theatron:pack");
            yaml.save(records.resolve(id + ".yml").toFile());
            QueuedExecutor io = new QueuedExecutor();
            FileContentBackpackStateStore store = store(root, io);
            store.start();
            io.runAll();
        }
        try (var files = Files.list(root.resolve("quarantine"))) {
            assertEquals(2, files.count(), "a second quarantine must not overwrite the first copy");
        }
    }

    @Test
    void aLateStaleWriteCannotLeaveTheOlderSnapshotOnDisk(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        AtomicBoolean interleaved = new AtomicBoolean();
        // The first write is already past its staleness check when a newer commit lands, so the older
        // snapshot genuinely completes after the newer one exists: out-of-order completion.
        store.beforeWrite(written -> {
            if (interleaved.compareAndSet(false, true)) {
                store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.DIRT, 5)});
            }
        });
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});
        io.runAll();

        assertTrue(interleaved.get(), "the interleaving must actually have happened");
        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        ItemStack survived = restarted.load(id).contents()[0];
        assertEquals(Material.DIRT, survived.getType(), "the newer commit is what reached disk");
        assertEquals(5, survived.getAmount());
        assertEquals(2L, restarted.load(id).revision());
    }

    @Test
    void aConflictWithdrawsTheContainerAndPreservesItsSnapshotAndRecord(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 2)}, 3);
        io.runAll();
        assertTrue(Files.exists(root.resolve("records").resolve(id + ".yml")));

        store.quarantineConflict(id, "two stacks presented one identity");
        assertThrows(ContentBackpackConflict.class, () -> store.load(id));
        io.runAll();

        assertFalse(Files.exists(root.resolve("records").resolve(id + ".yml")),
            "the record leaves gameplay, so a restart cannot quietly reopen it");
        String quarantined = read(root.resolve("quarantine"));
        assertTrue(quarantined.contains("conflict-snapshot"), quarantined);
        assertTrue(quarantined.contains("conflict-record"), quarantined);
        assertTrue(quarantined.contains("two stacks presented one identity"), "the context is preserved");
        Path snapshot;
        try (var files = Files.list(root.resolve("quarantine"))) {
            snapshot = files.filter(path -> path.getFileName().toString().contains("conflict-snapshot")
                    && !path.getFileName().toString().endsWith(".tmp"))
                .findFirst().orElseThrow();
        }
        // Read back through the item codec rather than grepped: 26.2 serializes stacks as data
        // components, so the material name is not guaranteed to appear verbatim in the file.
        java.util.List<?> preserved = YamlConfiguration.loadConfiguration(snapshot.toFile()).getList("items");
        assertNotNull(preserved);
        java.util.Map<String, Object> serialized = new java.util.LinkedHashMap<>();
        ((java.util.Map<?, ?>) preserved.get(0)).forEach((key, value) -> serialized.put((String) key, value));
        ItemStack contents = ItemStack.deserialize(serialized);
        assertEquals(Material.EMERALD, contents.getType(), "and so are the contents");
        assertEquals(2, contents.getAmount());
        assertTrue(store.diagnostics().get(id.toString()).startsWith("conflict:"));
    }

    @Test
    void grantTimeCapacitySurvivesARestartAndARowlessSaveKeepsIt(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[27], 3);
        store.save(id, "theatron:pack", new ItemStack[27]);
        assertEquals(3, store.load(id).rows(), "a save that states no capacity keeps the granted one");
        io.runAll();

        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        assertEquals(3, restarted.load(id).rows());
    }

    @Test
    void aDrainReportsCleanOnlyOnceEveryAdmittedWriteHasLanded(@TempDir Path root) throws Exception {
        FileContentBackpackStateStore store = store(root, Runnable::run);
        store.start();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});

        FileContentBackpackStateStore.DrainResult drain = store.drainForShutdown(java.time.Duration.ofSeconds(1));

        assertTrue(drain.clean());
        assertTrue(drain.outstanding().isEmpty());
        assertThrows(ContentBackpackStoreUnavailable.class,
            () -> store.save(id, "theatron:pack", new ItemStack[0]),
            "after the drain begins nothing more is admitted, because nothing more could be made durable");
    }

    @Test
    void aDrainThatRunsOutOfTimeIsReportedUnsuccessfulWithItsOutstandingWrites(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runNext();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});

        // The queue is never run: the write stays admitted but never lands.
        FileContentBackpackStateStore.DrainResult drain = store.drainForShutdown(java.time.Duration.ofMillis(120));

        assertFalse(drain.clean(), "a clean shutdown is never reported while a write remains outstanding");
        assertTrue(drain.timedOut());
        assertEquals(java.util.Set.of(id), drain.outstanding());
    }

    @Test
    void aDrainStopsEarlyAndReportsUnsuccessfulWhenWritesKeepFailing(@TempDir Path root) throws Exception {
        FileContentBackpackStateStore store = new FileContentBackpackStateStore(
            root, Runnable::run, Logger.getLogger("backpack-store-test"), () -> {});
        store.start();
        store.beforeWrite(ignored -> { throw new IllegalStateException("disk unavailable"); });
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});

        long started = System.nanoTime();
        FileContentBackpackStateStore.DrainResult drain = store.drainForShutdown(java.time.Duration.ofSeconds(30));

        assertFalse(drain.clean());
        assertFalse(drain.timedOut(), "it failed; it did not merely run out of time");
        assertTrue(java.time.Duration.ofNanos(System.nanoTime() - started).toSeconds() < 5,
            "waiting longer cannot help once every remaining write has spent its retries");
        assertEquals(java.util.Set.of(id), drain.outstanding());
    }

    @Test
    void aContainerWhoseWritesKeepFailingRefusesNewSessionsAndIsReported(@TempDir Path root) throws Exception {
        FileContentBackpackStateStore store = new FileContentBackpackStateStore(
            root, Runnable::run, Logger.getLogger("backpack-store-test"), () -> {});
        store.start();
        store.beforeWrite(ignored -> { throw new IllegalStateException("disk unavailable"); });
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});

        ContentBackpackStoreUnavailable refusal =
            assertThrows(ContentBackpackStoreUnavailable.class, () -> store.load(id));
        assertEquals(ContentBackpackStoreUnavailable.Reason.FAILING, refusal.reason(),
            "anything admitted now would join a snapshot that exists only in memory");
        FileContentBackpackStateStore.Health health = store.health();
        assertTrue(health.failing().containsKey(id), "and the operator can see it");
        assertTrue(health.failing().get(id).startsWith("write failed"));

        store.beforeWrite(ignored -> {});
        assertThrows(ContentBackpackStoreUnavailable.class, () -> store.load(id));
        assertNotNull(store.load(id), "once a write lands again, the container is usable");
        assertTrue(store.health().failing().isEmpty());
    }

    @Test
    void aMarkerLeftByAnUncleanShutdownQuarantinesTheContainerWithContext(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        UUID viewer = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 3)}, 2);
        io.runAll();
        store.markDirty(id, "theatron:pack", viewer, 1).toCompletableFuture();
        io.runAll();
        long closing = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 9)}, 2);
        store.clearDirtyWhenDurable(id, closing);
        // Crash: the closing write never ran, so its marker is still on disk.

        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();

        assertThrows(ContentBackpackConflict.class, () -> restarted.load(id));
        String quarantined = read(root.resolve("quarantine"));
        assertTrue(quarantined.contains("unclean-record"), quarantined);
        assertTrue(quarantined.contains("unclean-marker"), quarantined);
        assertTrue(restarted.health().quarantined().get(id).contains(viewer.toString()),
            "the diagnostic names the session that never reached a durable close");
    }

    @Test
    void aGracefulCloseRemovesTheMarkerOnceTheClosingWriteLands(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        store.markDirty(id, "theatron:pack", UUID.randomUUID(), 0);
        io.runAll();
        assertTrue(Files.exists(root.resolve("dirty").resolve(id + ".yml")));

        long closing = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 4)}, 2);
        store.clearDirtyWhenDurable(id, closing);
        assertTrue(Files.exists(root.resolve("dirty").resolve(id + ".yml")),
            "the marker outlives the close until the closing write is on disk");
        io.runAll();

        assertFalse(Files.exists(root.resolve("dirty").resolve(id + ".yml")));
        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        assertEquals(4, restarted.load(id).contents()[0].getAmount(), "a graceful restart trusts it");
    }

    @Test
    void aMarkerThatCannotBeWrittenFailsTheOpenAndLeavesNothingToQuarantine(@TempDir Path root) throws Exception {
        FileContentBackpackStateStore store = store(root, Runnable::run);
        store.start();
        Files.delete(root.resolve("dirty"));
        Files.writeString(root.resolve("dirty"), "a file where the directory belongs");
        UUID id = UUID.randomUUID();

        var marked = store.markDirty(id, "theatron:pack", UUID.randomUUID(), 0).toCompletableFuture();

        assertTrue(marked.isCompletedExceptionally(), "no marker means no session, so there is no transfer to lose");
        assertTrue(store.health().quarantined().isEmpty());
    }

    @Test
    void anInterruptedWriteLeavesTheRecordIntactAndIsKeptAsEvidence(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 3)}, 1);
        io.runAll();
        store.afterTemporaryWrite(ignored -> { throw new SimulatedCrash(); });
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 9)}, 1);

        assertThrows(SimulatedCrash.class, io::runNext, "the process stops between the temporary file and the move");
        assertTrue(Files.exists(root.resolve("records").resolve(id + ".yml.tmp")));

        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        assertEquals(3, restarted.load(id).contents()[0].getAmount(),
            "the replacement is atomic, so the last complete record survives");
        assertTrue(read(root.resolve("quarantine")).contains("interrupted-write"),
            "and the half-written file is kept as evidence rather than discarded");
    }

    @Test
    void theStatusSurfaceStatesTheCrashPolicyAlongsideFailuresAndQuarantines() {
        UUID failing = UUID.randomUUID();
        UUID withdrawn = UUID.randomUUID();
        var lines = ContentBackpackStatusCommand.render(new FileContentBackpackStateStore.Health(
            "ready", 2, java.util.Map.of(failing, "write failed: disk full"),
            java.util.Map.of(withdrawn, "conflict: two copies")));
        var text = lines.stream().map(line -> line.label() + " " + line.value()).toList();

        assertTrue(text.contains("Writes failing 1"), text.toString());
        assertTrue(text.contains("  " + failing + " write failed: disk full"), text.toString());
        assertTrue(text.contains("Quarantined 1"), text.toString());
        assertTrue(text.contains("Crash policy " + ContentBackpackStatusCommand.CRASH_POLICY),
            "the operator is told plainly what a crash can and cannot promise");
    }

    @Test
    void aReopenBeforeTheLastCloseLandsKeepsItsOwnMarker(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        Path marker = root.resolve("dirty").resolve(id + ".yml");
        store.markDirty(id, "theatron:pack", UUID.randomUUID(), 0);
        io.runAll();
        long closing = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 1)}, 1);
        store.clearDirtyWhenDurable(id, closing);
        store.markDirty(id, "theatron:pack", UUID.randomUUID(), closing);

        io.runLast();   // the reopened session's marker lands first,
        io.runAll();    // then the earlier close's write
        assertTrue(Files.exists(marker), "the earlier close landing must not release the reopened session's marker");

        long reclosing = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 2)}, 1);
        store.clearDirtyWhenDurable(id, reclosing);
        io.runAll();
        assertFalse(Files.exists(marker), "only its own close releases it");
    }

    @Test
    void aMarkerWriteStillQueuedWhenItsSessionClosesDurablyIsNeverWritten(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        var marked = store.markDirty(id, "theatron:pack", UUID.randomUUID(), 0).toCompletableFuture();
        long closing = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 5)}, 1);
        store.clearDirtyWhenDurable(id, closing);

        io.runLast();   // shutdown: the close's write lands and releases the marker on one I/O thread
        io.runAll();    // before the open's marker write ever runs on the other
        assertFalse(Files.exists(root.resolve("dirty").resolve(id + ".yml")),
            "a cleanly closed container must not be left looking dirty");
        assertTrue(marked.isDone() && !marked.isCompletedExceptionally());

        QueuedExecutor restartIo = new QueuedExecutor();
        FileContentBackpackStateStore restarted = store(root, restartIo);
        restarted.start();
        restartIo.runAll();
        assertEquals(5, restarted.load(id).contents()[0].getAmount(), "so the next start trusts it");
    }

    @Test
    void anAbandonedReopenKeepsTheMarkerUntilTheEarlierCloseLands(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        Path marker = root.resolve("dirty").resolve(id + ".yml");
        store.markDirty(id, "theatron:pack", UUID.randomUUID(), 0);
        io.runAll();
        long closing = store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.EMERALD, 1)}, 1);
        store.clearDirtyWhenDurable(id, closing);
        store.markDirty(id, "theatron:pack", UUID.randomUUID(), closing);
        io.runLast();

        store.abandonDirty(id);
        assertTrue(Files.exists(marker),
            "the reopened session never opened, but the marker still guards the earlier close, not yet on disk");
        io.runAll();
        assertFalse(Files.exists(marker), "and goes once that close lands");
    }

    @Test
    void aModuleDisabledWhileTheServerRunsDoesNotWaitForItsWrites(@TempDir Path root) throws Exception {
        QueuedExecutor io = new QueuedExecutor();
        FileContentBackpackStateStore store = store(root, io);
        store.start();
        io.runAll();
        UUID id = UUID.randomUUID();
        store.save(id, "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});
        java.util.List<java.util.logging.LogRecord> logged = new java.util.ArrayList<>();

        long started = System.nanoTime();
        ContentModule.drainBackpacks(store, false, capturing(logged));

        assertTrue(java.time.Duration.ofNanos(System.nanoTime() - started).toMillis() < 1000,
            "a quarantine or unload runs on the primary thread, which must not wait on durable I/O");
        assertEquals(1, logged.size());
        assertEquals(java.util.logging.Level.WARNING, logged.get(0).getLevel());
        assertTrue(logged.get(0).getMessage().contains("still in flight"), logged.get(0).getMessage());
        assertFalse(logged.get(0).getMessage().contains("UNSUCCESSFUL"), "nothing has failed");
        io.runAll();
        assertTrue(Files.isRegularFile(root.resolve("records").resolve(id + ".yml")), "and the write lands afterwards");
    }

    @Test
    void aStoppingServerWaitsForItsWritesBeforeReporting(@TempDir Path root) throws Exception {
        AsyncExecutor slow = task -> new Thread(() -> {
            java.util.concurrent.locks.LockSupport.parkNanos(java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(200));
            task.run();
        }).start();
        FileContentBackpackStateStore store = store(root, slow);
        store.start();
        while (!store.ready()) Thread.onSpinWait();
        store.save(UUID.randomUUID(), "theatron:pack", new ItemStack[]{new ItemStack(Material.STONE, 1)});
        java.util.List<java.util.logging.LogRecord> logged = new java.util.ArrayList<>();

        ContentModule.drainBackpacks(store, true, capturing(logged));

        assertEquals(1, logged.size());
        assertEquals("Backpack storage drained cleanly", logged.get(0).getMessage(),
            "a stopping server waits within its bound, so a write landing in time is reported clean");
    }

    private static Logger capturing(java.util.List<java.util.logging.LogRecord> records) {
        Logger logger = Logger.getAnonymousLogger();
        logger.setUseParentHandlers(false);
        logger.addHandler(new java.util.logging.Handler() {
            @Override public void publish(java.util.logging.LogRecord record) { records.add(record); }
            @Override public void flush() {}
            @Override public void close() {}
        });
        return logger;
    }

    /** Escapes the writer's own failure handling, the way a process stop would. */
    private static final class SimulatedCrash extends Error {}

    private static FileContentBackpackStateStore store(Path root, AsyncExecutor async) {
        return new FileContentBackpackStateStore(root, async, Logger.getLogger("backpack-store-test"));
    }

    private static void write(Path path, String key, Material material) throws Exception {
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("schema-version", 1);
        yaml.set("item-key", key);
        yaml.set("items", Arrays.asList(new ItemStack(material)));
        yaml.save(path.toFile());
    }

    private static String read(Path directory) {
        try (var files = Files.list(directory)) {
            return files.map(path -> {
                try { return path + "\n" + Files.readString(path); }
                catch (Exception failure) { return failure.toString(); }
            }).collect(java.util.stream.Collectors.joining("\n"));
        } catch (Exception failure) {
            return failure.toString();
        }
    }

    private static final class QueuedExecutor implements AsyncExecutor {
        private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        void runNext() { tasks.remove().run(); }
        /** The newest task first: how a second durable I/O thread overtakes the first. */
        void runLast() { tasks.removeLast().run(); }
        void runAll() { while (!tasks.isEmpty()) tasks.remove().run(); }
    }
}
