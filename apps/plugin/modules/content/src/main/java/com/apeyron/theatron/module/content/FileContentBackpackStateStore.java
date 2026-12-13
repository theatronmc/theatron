package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.inventory.ItemStack;

import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Durable write-behind container store: backpacks' containers, keyed by the id their stack carries, and furniture instances'
 * containers, keyed by the instance's id. Disk discovery, quarantine and writes stay off
 * Paper's event thread; event handlers only read or replace immutable in-memory snapshots.
 *
 * <p>A container that fails validation or presents a conflicting identity is withdrawn rather than
 * forgotten. Loading it throws instead of returning null, because null means "never written" and
 * would open it empty, after which the next close would write a fresh record over the evidence.
 *
 * <p><b>Crash policy.</b> Backpack records and Minecraft player inventories are saved by different
 * stores at different times, so an abrupt crash can roll them back independently. This store does not
 * claim lossless transfers across them. It guarantees less and says so: a graceful shutdown drains
 * every admitted write within a bounded window and reports an unsuccessful drain rather than a clean
 * one; a session is durably marked dirty before it can admit a transfer; and any container whose
 * marker survives to the next start is quarantined with its last durable record and the marker's
 * context, never merged, refunded or replayed. Clearing a quarantine is a future explicit recovery
 * decision; nothing here does it automatically.
 */
final class FileContentBackpackStateStore implements ContentBackpackStateStore {
    private static final int SCHEMA_VERSION = 1;
    private static final int AUTOMATIC_WRITE_ATTEMPTS = 3;
    /** Six rows of nine: the largest capacity a Definition may grant. */
    private static final int MAX_SLOTS = 54;

    /** Outcome of a shutdown drain. Clean only when no admitted write remains outstanding. */
    record DrainResult(boolean clean, boolean timedOut, Set<UUID> outstanding) {
        DrainResult { outstanding = Set.copyOf(outstanding); }
    }

    /** What an operator needs to see: whether storage works, and which containers it failed. */
    record Health(String state, int pendingWrites, Map<UUID, String> failing, Map<UUID, String> quarantined) {
        Health {
            failing = Map.copyOf(failing);
            quarantined = Map.copyOf(quarantined);
        }
    }

    private final Path records;
    private final Path quarantine;
    private final Path dirty;
    private final AsyncExecutor async;
    private final Logger logger;
    private final Runnable retryPause;
    private final Map<UUID, BackpackState> states = new ConcurrentHashMap<>();
    private final Map<UUID, AtomicLong> revisions = new ConcurrentHashMap<>();
    private final Map<UUID, PendingWrite> pendingWrites = new ConcurrentHashMap<>();
    private final Set<UUID> scheduledWrites = ConcurrentHashMap.newKeySet();
    private final Set<UUID> quarantined = ConcurrentHashMap.newKeySet();
    /** Containers whose automatic retry budget is spent: their latest admitted state is only in memory. */
    private final Set<UUID> exhausted = ConcurrentHashMap.newKeySet();
    /** The highest revision known to have reached disk, per container. */
    private final Map<UUID, Long> durable = new ConcurrentHashMap<>();
    /** A dirty marker waiting for the write at this revision to land before it may be removed. */
    private final Map<UUID, MarkerRelease> dirtyUntil = new ConcurrentHashMap<>();
    private final Map<UUID, Marker> markers = new ConcurrentHashMap<>();
    private final Map<String, String> diagnostics = new ConcurrentHashMap<>();
    private final AtomicBoolean started = new AtomicBoolean();
    private final AtomicBoolean ready = new AtomicBoolean();
    private final AtomicBoolean failed = new AtomicBoolean();
    private final AtomicBoolean acceptingWrites = new AtomicBoolean(true);
    private volatile Consumer<UUID> beforeWrite = ignored -> {};
    private volatile Consumer<UUID> afterTemporaryWrite = ignored -> {};

    FileContentBackpackStateStore(Path root, AsyncExecutor async, Logger logger) {
        this(root, async, logger, () -> java.util.concurrent.locks.LockSupport.parkNanos(
            java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(25)));
    }

    FileContentBackpackStateStore(Path root, AsyncExecutor async, Logger logger, Runnable retryPause) {
        Path stateRoot = root.toAbsolutePath().normalize();
        this.records = stateRoot.resolve("records");
        this.quarantine = stateRoot.resolve("quarantine");
        this.dirty = stateRoot.resolve("dirty");
        this.async = java.util.Objects.requireNonNull(async, "async executor");
        this.logger = java.util.Objects.requireNonNull(logger, "logger");
        this.retryPause = java.util.Objects.requireNonNull(retryPause, "retry pause");
    }

    void start() {
        if (!started.compareAndSet(false, true)) return;
        async.execute(() -> {
            try {
                loadFromDisk();
                ready.set(true);
            } catch (Exception failure) {
                // Recorded as failed, not left looking like a slow start: a player would otherwise be
                // told to try again shortly by a store that will never become ready.
                failed.set(true);
                diagnostics.put("store", "startup failed: " + message(failure));
                logger.log(Level.SEVERE, "Backpack state store could not start", failure);
            }
        });
    }

    @Override
    public BackpackState load(UUID backpackId) {
        requireReady();
        if (quarantined.contains(backpackId)) throw new ContentBackpackConflict(backpackId);
        if (exhausted.contains(backpackId)) {
            // One more attempt, and no new session meanwhile: anything admitted now would join a
            // snapshot that already exists only in memory.
            schedulePending(backpackId);
            throw new ContentBackpackStoreUnavailable(ContentBackpackStoreUnavailable.Reason.FAILING);
        }
        BackpackState current = states.get(backpackId);
        if (current != null) {
            schedulePending(backpackId);
            return copy(current);
        }
        return null;
    }

    @Override
    public long save(UUID backpackId, String itemKey, ItemStack[] contents, int rows) {
        requireReady();
        synchronized (revision(backpackId)) {
            return commit(backpackId, itemKey, contents, rows);
        }
    }

    @Override
    public void quarantineConflict(UUID backpackId, String context) {
        requireReady();
        synchronized (revision(backpackId)) {
            if (!quarantined.add(backpackId)) return;
            // No further write may recreate the record once the container has been withdrawn.
            pendingWrites.remove(backpackId);
        }
        BackpackState snapshot = states.get(backpackId);
        diagnostics.put(backpackId.toString(), "conflict: " + context);
        logger.warning("Quarantined backpack " + backpackId + " after conflicting identities: " + context);
        async.execute(() -> preserveConflict(backpackId, snapshot, context));
    }

    @Override
    public CompletionStage<Void> markDirty(UUID backpackId, String itemKey, UUID viewer, long admittedRevision) {
        try {
            requireReady();
            if (!acceptingWrites.get()) throw new ContentBackpackStoreUnavailable(ContentBackpackStoreUnavailable.Reason.CLOSING);
            if (quarantined.contains(backpackId)) throw new ContentBackpackConflict(backpackId);
        } catch (RuntimeException refused) {
            return CompletableFuture.failedFuture(refused);
        }
        // Taken now, on the calling thread, not when the write runs: from this call on the marker is
        // this session's, and a release still pending for an earlier session must not delete it.
        Marker marker = marker(backpackId);
        long epoch = marker.epoch.incrementAndGet();
        dirtyUntil.remove(backpackId);
        CompletableFuture<Void> marked = new CompletableFuture<>();
        try {
            async.execute(() -> {
                try {
                    synchronized (marker) {
                        // Already released: its session closed durably before this write ever ran, and
                        // writing it now would leave a marker nothing will remove.
                        if (marker.released < epoch) writeMarker(backpackId, itemKey, viewer, admittedRevision);
                    }
                    marked.complete(null);
                } catch (Exception failure) {
                    diagnostics.put(backpackId.toString(), "dirty marker failed: " + message(failure));
                    logger.warning("Could not mark backpack " + backpackId + " dirty: " + message(failure));
                    marked.completeExceptionally(failure);
                }
            });
        } catch (RuntimeException rejected) {
            marked.completeExceptionally(rejected);
        }
        return marked;
    }

    @Override
    public void clearDirtyWhenDurable(UUID backpackId, long closingRevision) {
        if (closingRevision < 0) return;
        long epoch = marker(backpackId).epoch.get();
        if (alreadyDurable(backpackId, closingRevision)) {
            scheduleMarkerDeletion(backpackId, epoch);
            return;
        }
        MarkerRelease release = new MarkerRelease(closingRevision, epoch);
        dirtyUntil.put(backpackId, release);
        // A write may have landed between the check above and the entry being recorded.
        if (alreadyDurable(backpackId, closingRevision) && dirtyUntil.remove(backpackId, release)) {
            scheduleMarkerDeletion(backpackId, epoch);
        }
    }

    @Override
    public void abandonDirty(UUID backpackId) {
        clearDirtyWhenDurable(backpackId, revision(backpackId).get());
    }

    /** Holding anything outranks saving: such a container stays refused whether or not its write has landed. */
    @Override
    public Condition condition(UUID id) {
        if (failed.get() || !ready.get()) return Condition.UNAVAILABLE;
        if (quarantined.contains(id)) return Condition.QUARANTINED;
        if (exhausted.contains(id)) return Condition.FAILING;
        BackpackState state = states.get(id);
        if (state != null && !empty(state.contents())) return Condition.HOLDS;
        return pendingWrites.containsKey(id) || dirtyUntil.containsKey(id) || markerHeld(id) ? Condition.SAVING : Condition.EMPTY;
    }

    @Override
    public boolean discardEmpty(UUID id) {
        if (condition(id) != Condition.EMPTY) return false;
        synchronized (revision(id)) {
            BackpackState state = states.get(id);
            if (pendingWrites.containsKey(id) || state != null && !empty(state.contents())) return false;
            states.remove(id);
        }
        try {
            async.execute(() -> {
                synchronized (revision(id)) {
                    // Written again since: that is not the container that was discarded.
                    if (states.containsKey(id) || pendingWrites.containsKey(id)) return;
                    try {
                        Files.deleteIfExists(records.resolve(id + ".yml"));
                    } catch (IOException failure) {
                        diagnostics.put(id.toString(), "discard failed: " + message(failure));
                        logger.warning("Could not delete the empty container record " + id + ": " + message(failure));
                    }
                }
            });
        } catch (RuntimeException rejected) {
            diagnostics.put(id.toString(), "discard scheduling failed: " + message(rejected));
            return false;
        }
        return true;
    }

    /** A session took the marker and its release has not run yet. */
    private boolean markerHeld(UUID id) {
        Marker marker = markers.get(id);
        return marker != null && marker.released < marker.epoch.get();
    }

    private static boolean empty(ItemStack[] contents) {
        for (ItemStack item : contents) if (item != null && !item.getType().isAir() && item.getAmount() > 0) return false;
        return true;
    }

    private long commit(UUID backpackId, String itemKey, ItemStack[] contents, int rows) {
        if (quarantined.contains(backpackId)) throw new ContentBackpackConflict(backpackId);
        if (!acceptingWrites.get()) throw new ContentBackpackStoreUnavailable(ContentBackpackStoreUnavailable.Reason.CLOSING);
        BackpackState previous = states.get(backpackId);
        // A save that does not state a capacity keeps the one the instance was granted.
        int granted = rows > 0 ? rows : previous == null ? 0 : previous.rows();
        long revision = revision(backpackId).incrementAndGet();
        BackpackState state = new BackpackState(itemKey, contents, revision, granted);
        states.put(backpackId, state);
        schedulePersist(backpackId, state, revision);
        return revision;
    }

    boolean ready() {
        return ready.get();
    }

    Map<String, String> diagnostics() {
        return Map.copyOf(diagnostics);
    }

    Health health() {
        String state = failed.get() ? "failed to start" : !ready.get() ? "starting"
            : !acceptingWrites.get() ? "closing" : "ready";
        Map<UUID, String> failing = new LinkedHashMap<>();
        for (UUID id : exhausted) failing.put(id, diagnostics.getOrDefault(id.toString(), "write failed"));
        Map<UUID, String> withdrawn = new LinkedHashMap<>();
        for (UUID id : quarantined) {
            withdrawn.put(id, diagnostics.getOrDefault(id.toString(),
                diagnostics.getOrDefault(id + ".yml", "quarantined")));
        }
        return new Health(state, pendingWrites.size(), failing, withdrawn);
    }

    /** Test seam: runs just before a record is written, after the staleness check has passed. */
    void beforeWrite(Consumer<UUID> hook) {
        this.beforeWrite = java.util.Objects.requireNonNull(hook, "hook");
    }

    /** Test seam: runs after the temporary file is written and before it replaces the record. */
    void afterTemporaryWrite(Consumer<UUID> hook) {
        this.afterTemporaryWrite = java.util.Objects.requireNonNull(hook, "hook");
    }

    /**
     * Stops admitting writes and waits, up to {@code timeout}, for every admitted write to reach disk.
     * Returns early once every write left has spent its retry budget, since waiting longer cannot help.
     * Reports clean only when nothing is outstanding — never merely because the wait ended.
     */
    DrainResult drainForShutdown(Duration timeout) {
        acceptingWrites.set(false);
        for (UUID id : List.copyOf(pendingWrites.keySet())) {
            try {
                schedulePending(id);
            } catch (RuntimeException rejected) {
                // Recorded by schedulePending; the id stays outstanding and the drain will say so.
            }
        }
        long deadline = System.nanoTime() + timeout.toNanos();
        while (!pendingWrites.isEmpty() && !onlyExhaustedRemain() && System.nanoTime() < deadline) retryPause.run();
        Set<UUID> outstanding = Set.copyOf(pendingWrites.keySet());
        boolean timedOut = !outstanding.isEmpty() && !onlyExhaustedRemain();
        return new DrainResult(outstanding.isEmpty(), timedOut, outstanding);
    }

    private boolean onlyExhaustedRemain() {
        for (UUID id : pendingWrites.keySet()) {
            if (!exhausted.contains(id) || scheduledWrites.contains(id)) return false;
        }
        return true;
    }

    /** Revision zero was never committed, so there is nothing to wait for. */
    private boolean alreadyDurable(UUID id, long revision) {
        Long landed = durable.get(id);
        return revision == 0 || landed != null && landed >= revision;
    }

    private void loadFromDisk() throws IOException {
        Files.createDirectories(records);
        Files.createDirectories(quarantine);
        Files.createDirectories(dirty);
        quarantineUncleanSessions();
        quarantineInterruptedWrites();
        for (Path file : yamlFiles(records)) loadRecord(file);
    }

    /** A marker that survived means its session never reached a durable close before the stop. */
    private void quarantineUncleanSessions() throws IOException {
        for (Path marker : yamlFiles(dirty)) {
            UUID id = idFrom(marker);
            if (id == null) {
                quarantine(marker, "invalid-marker-filename");
                continue;
            }
            String context;
            try {
                YamlConfiguration yaml = YamlConfiguration.loadConfiguration(marker.toFile());
                context = "session open at an unclean shutdown: viewer " + yaml.getString("viewer")
                    + ", admitted revision " + yaml.getLong("admitted-revision", -1L)
                    + ", opened " + yaml.getString("opened-at");
            } catch (Exception unreadable) {
                context = "session open at an unclean shutdown; marker unreadable";
            }
            quarantined.add(id);
            diagnostics.put(id.toString(), context);
            Path record = records.resolve(id + ".yml");
            if (Files.exists(record)) Files.move(record, uniqueQuarantineTarget(id + ".yml.unclean-record"));
            Files.move(marker, uniqueQuarantineTarget(id + ".yml.unclean-marker"));
            logger.warning("Quarantined backpack " + id + ": " + context);
        }
        // A marker still being written when the process stopped never completed, so no session opened.
        try (var leftovers = Files.list(dirty)) {
            for (Path partial : leftovers.filter(path -> path.getFileName().toString().endsWith(".tmp")).toList()) {
                Files.deleteIfExists(partial);
            }
        }
    }

    /** The record itself is intact — the replacement is atomic — but the interrupted write is evidence. */
    private void quarantineInterruptedWrites() throws IOException {
        try (var files = Files.list(records)) {
            for (Path partial : files.filter(path -> path.getFileName().toString().endsWith(".yml.tmp")).toList()) {
                Files.move(partial, uniqueQuarantineTarget(partial.getFileName() + ".interrupted-write"));
                diagnostics.put(partial.getFileName().toString(), "interrupted-write");
                logger.warning("Kept an interrupted backpack write as evidence: " + partial.getFileName());
            }
        }
    }

    private void loadRecord(Path file) {
        UUID id = idFrom(file);
        if (id == null) {
            quarantine(file, "invalid-record-filename");
            return;
        }
        try {
            YamlConfiguration yaml = YamlConfiguration.loadConfiguration(file.toFile());
            if (yaml.getInt("schema-version", -1) != SCHEMA_VERSION) {
                throw new IllegalArgumentException("unsupported schema version");
            }
            String declared = yaml.getString("container-id");
            if (declared != null && !declared.equals(id.toString())) {
                throw new IllegalArgumentException("record names another container");
            }
            String itemKey = yaml.getString("item-key");
            // Persisted so a restart cannot hand a session a revision an older record already used.
            long revision = Math.max(0L, yaml.getLong("revision", 0L));
            int rows = yaml.getInt("rows", 0);
            if (rows < 0 || rows > 6) throw new IllegalArgumentException("capacity out of range");
            ItemStack[] contents = items(yaml);
            if (contents.length > MAX_SLOTS) throw new IllegalArgumentException("more slots than any capacity");
            BackpackState state = new BackpackState(itemKey, contents, revision, rows);
            if (states.putIfAbsent(id, state) != null) throw new IllegalArgumentException("duplicate backpack UUID");
            revision(id).set(revision);
            durable.put(id, revision);
        } catch (Exception invalid) {
            // Withdrawn, not forgotten: a later open must refuse rather than start this container empty.
            quarantined.add(id);
            quarantine(file, "invalid-record-" + safeReason(invalid));
        }
    }

    private void schedulePersist(UUID id, BackpackState state, long revision) {
        pendingWrites.put(id, new PendingWrite(state, revision, 1));
        schedulePending(id);
    }

    private void schedulePending(UUID id) {
        if (!pendingWrites.containsKey(id) || !scheduledWrites.add(id)) return;
        try {
            async.execute(() -> persistPending(id));
        } catch (RuntimeException rejected) {
            scheduledWrites.remove(id);
            diagnostics.put(id.toString(), "write scheduling failed: " + message(rejected));
            throw rejected;
        }
    }

    private void persistPending(UUID id) {
        PendingWrite last = null;
        try {
            while (true) {
                PendingWrite pending = pendingWrites.get(id);
                if (pending == null) return;
                last = pending;
                if (revision(id).get() != pending.revision()) return;
                if (quarantined.contains(id)) {
                    pendingWrites.remove(id, pending);
                    return;
                }
                try {
                    beforeWrite.accept(id);
                    write(id, pending.state());
                    durable.merge(id, pending.revision(), Math::max);
                    exhausted.remove(id);
                    if (pendingWrites.remove(id, pending)) diagnostics.remove(id.toString());
                    MarkerRelease until = dirtyUntil.get(id);
                    if (until != null && pending.revision() >= until.revision() && dirtyUntil.remove(id, until)) {
                        deleteMarker(id, until.epoch());
                    }
                    // A write already past the check can land after a withdrawal; move it out too.
                    if (quarantined.contains(id)) preserveConflict(id, null, "write landed after quarantine");
                } catch (Exception failure) {
                    diagnostics.put(id.toString(), "write failed: " + message(failure));
                    logger.warning("Could not persist backpack " + id + ": " + message(failure));
                    if (pending.attempt() >= AUTOMATIC_WRITE_ATTEMPTS) {
                        if (exhausted.add(id)) {
                            logger.severe("Backpack " + id + " could not be saved after " + AUTOMATIC_WRITE_ATTEMPTS
                                + " attempts; its latest contents exist only in memory: " + message(failure));
                        }
                        return;
                    }
                    if (pendingWrites.replace(id, pending, pending.nextAttempt())) retryPause.run();
                }
            }
        } finally {
            scheduledWrites.remove(id);
            if (pendingWrites.get(id) != last) schedulePending(id);
        }
    }

    private void write(UUID id, BackpackState state) throws IOException {
        Files.createDirectories(records);
        writeYaml(records.resolve(id + ".yml"), id, state, null, true);
    }

    private void writeMarker(UUID id, String itemKey, UUID viewer, long admittedRevision) throws IOException {
        Files.createDirectories(dirty);
        Path target = dirty.resolve(id + ".yml");
        Path temporary = dirty.resolve(id + ".yml.tmp");
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("container-id", id.toString());
        yaml.set("item-key", itemKey);
        yaml.set("viewer", viewer.toString());
        yaml.set("admitted-revision", admittedRevision);
        yaml.set("opened-at", java.time.Instant.now().toString());
        byte[] bytes = yaml.saveToString().getBytes(StandardCharsets.UTF_8);
        // Synced before it is published: a marker that could be lost in a crash would let the very
        // session it describes escape quarantine.
        try (FileOutputStream out = new FileOutputStream(temporary.toFile())) {
            out.write(bytes);
            out.getFD().sync();
        }
        try {
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    private void scheduleMarkerDeletion(UUID id, long epoch) {
        try {
            async.execute(() -> deleteMarker(id, epoch));
        } catch (RuntimeException rejected) {
            diagnostics.put(id.toString(), "marker cleanup scheduling failed: " + message(rejected));
        }
    }

    /** Deletes the marker only for the session that requested it; a newer session's marker is its own. */
    private void deleteMarker(UUID id, long epoch) {
        Marker marker = marker(id);
        synchronized (marker) {
            if (marker.epoch.get() != epoch) return;
            marker.released = epoch;
            try {
                Files.deleteIfExists(dirty.resolve(id + ".yml"));
            } catch (IOException failure) {
                diagnostics.put(id.toString(), "marker cleanup failed: " + message(failure));
                logger.warning("Could not clear the dirty marker of backpack " + id + ": " + message(failure));
            }
        }
    }

    /** Keeps both halves of a conflict: the last authoritative snapshot and the record file itself. */
    private void preserveConflict(UUID id, BackpackState snapshot, String context) {
        try {
            Files.createDirectories(quarantine);
            if (snapshot != null) {
                writeYaml(uniqueQuarantineTarget(id + ".yml.conflict-snapshot"), id, snapshot, context, false);
            }
            Path record = records.resolve(id + ".yml");
            if (Files.exists(record)) Files.move(record, uniqueQuarantineTarget(id + ".yml.conflict-record"));
            Path marker = dirty.resolve(id + ".yml");
            if (Files.exists(marker)) Files.move(marker, uniqueQuarantineTarget(id + ".yml.conflict-marker"));
        } catch (IOException failure) {
            diagnostics.put(id.toString(), "conflict: " + context + "; preservation failed: " + message(failure));
            logger.warning("Could not preserve conflicting backpack " + id + ": " + message(failure));
        }
    }

    private void writeYaml(Path target, UUID id, BackpackState state, String context, boolean live) throws IOException {
        Path temporary = target.resolveSibling(target.getFileName() + ".tmp");
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("schema-version", SCHEMA_VERSION);
        yaml.set("container-id", id.toString());
        yaml.set("item-key", state.itemKey());
        yaml.set("revision", state.revision());
        yaml.set("rows", state.rows());
        List<Object> serialized = new ArrayList<>();
        for (ItemStack item : state.contents()) serialized.add(item == null ? null : item.serialize());
        yaml.set("items", serialized);
        if (context != null) yaml.set("quarantine-context", context);
        yaml.save(temporary.toFile());
        if (live) afterTemporaryWrite.accept(id);
        try {
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private void quarantine(Path source, String reason) {
        String diagnostic = reason.replaceAll("[^a-z0-9-]", "-");
        diagnostics.put(source.getFileName().toString(), diagnostic);
        try {
            Files.createDirectories(quarantine);
            // Never overwrite an earlier quarantined copy: each one is evidence.
            Path target = uniqueQuarantineTarget(source.getFileName() + "." + diagnostic);
            Files.move(source, target);
            logger.warning("Quarantined backpack state " + source.getFileName() + ": " + diagnostic);
        } catch (IOException failure) {
            diagnostics.put(source.getFileName().toString(), diagnostic + "; quarantine failed: " + message(failure));
            logger.warning("Could not quarantine backpack state " + source + ": " + message(failure));
        }
    }

    private Path uniqueQuarantineTarget(String name) {
        Path candidate = quarantine.resolve(name);
        for (int suffix = 1; Files.exists(candidate); suffix++) candidate = quarantine.resolve(name + "." + suffix);
        return candidate;
    }

    private void requireReady() {
        if (failed.get()) throw new ContentBackpackStoreUnavailable(ContentBackpackStoreUnavailable.Reason.FAILED);
        if (!ready.get()) throw new ContentBackpackStoreUnavailable(ContentBackpackStoreUnavailable.Reason.STARTING);
    }

    private AtomicLong revision(UUID id) {
        return revisions.computeIfAbsent(id, ignored -> new AtomicLong());
    }

    private static List<Path> yamlFiles(Path directory) throws IOException {
        if (!Files.isDirectory(directory)) return List.of();
        try (var files = Files.list(directory)) {
            return files.filter(Files::isRegularFile)
                .filter(path -> path.getFileName().toString().endsWith(".yml"))
                .sorted(Comparator.comparing(path -> path.getFileName().toString()))
                .toList();
        }
    }

    private static UUID idFrom(Path file) {
        String name = file.getFileName().toString();
        if (!name.endsWith(".yml")) return null;
        try {
            return UUID.fromString(name.substring(0, name.length() - 4));
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private static ItemStack[] items(YamlConfiguration yaml) {
        List<?> source = yaml.getList("items", List.of());
        List<ItemStack> result = new ArrayList<>(source.size());
        for (Object value : source) {
            if (value == null) result.add(null);
            else if (value instanceof ItemStack item) result.add(item.clone());
            else if (value instanceof Map<?, ?> serialized) result.add(ItemStack.deserialize(stringMap(serialized)));
            else throw new IllegalArgumentException("items contains a non-item value");
        }
        return result.toArray(ItemStack[]::new);
    }

    private static BackpackState copy(BackpackState state) {
        return new BackpackState(state.itemKey(), state.contents(), state.revision(), state.rows());
    }

    private static Map<String, Object> stringMap(Map<?, ?> source) {
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        source.forEach((key, value) -> {
            if (!(key instanceof String name)) throw new IllegalArgumentException("item map has a non-string key");
            result.put(name, value);
        });
        return result;
    }

    private static String safeReason(Exception failure) {
        String value = message(failure).toLowerCase(java.util.Locale.ROOT).replaceAll("[^a-z0-9]+", "-");
        return value.isBlank() ? "unknown" : value.substring(0, Math.min(value.length(), 80));
    }

    private static String message(Throwable failure) {
        return failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage();
    }

    private Marker marker(UUID id) {
        return markers.computeIfAbsent(id, ignored -> new Marker());
    }

    private record PendingWrite(BackpackState state, long revision, int attempt) {
        PendingWrite nextAttempt() {
            return new PendingWrite(state, revision, attempt + 1);
        }
    }

    /**
     * Every session of one container shares a single marker file, so ownership is tracked by epoch: each
     * markDirty takes a new one on the calling thread, and a marker write or deletion acts only for the
     * epoch it captured. Both run under this object's lock, off the main thread; the main thread only
     * ever bumps the epoch, which never waits on disk.
     */
    private static final class Marker {
        private final AtomicLong epoch = new AtomicLong();
        /** The newest epoch released; a marker write for it or anything older has nothing left to guard. Read unlocked by
         * {@link #condition}, hence volatile. */
        private volatile long released;
    }

    /** A marker release waiting for the write at {@code revision}, on behalf of the session at {@code epoch}. */
    private record MarkerRelease(long revision, long epoch) {}
}
