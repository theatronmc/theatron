package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.AsyncExecutor;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.FileOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Durable per-chunk journal protocol shared by Content-owned runtime records. Record codecs own only
 * domain serialization and validation; this module owns ordering, coalescing, retries, schema fencing,
 * atomic replacement, backup, quarantine and shutdown drain.
 */
final class FileContentJournal<R> {
    static final int AUTOMATIC_WRITE_ATTEMPTS = 3;
    private static final Pattern FILE = Pattern.compile("(-?\\d{1,8})_(-?\\d{1,8})\\.json");
    private static final Pattern SENTINEL = Pattern.compile("(-?\\d{1,8})_(-?\\d{1,8})\\.json\\.quarantined");
    private static final Set<String> FILE_FIELDS = Set.of("schemaVersion", "worldId", "chunkX", "chunkZ", "records");
    private static final Map<Path, FileContentJournal<?>> OWNERS = new ConcurrentHashMap<>();

    interface Codec<R> {
        String subject();
        int currentSchema();
        int legacySchema();
        int maximumRecords();
        JsonArray encode(List<R> records);
        List<R> decode(ContentBlockInstance.Chunk chunk, JsonArray records, boolean legacy);
    }

    record Index(Set<ContentBlockInstance.Chunk> chunks, Map<ContentBlockInstance.Chunk, String> quarantined) {
        Index {
            chunks = Set.copyOf(chunks);
            quarantined = Map.copyOf(quarantined);
        }
    }

    record Loaded<R>(List<R> records, String quarantined) {
        Loaded { records = List.copyOf(records); }
    }

    record DrainResult(boolean clean, boolean timedOut, Set<ContentBlockInstance.Chunk> outstanding) {
        DrainResult { outstanding = Set.copyOf(outstanding); }
    }

    private record Snapshot<R>(List<R> records, List<CompletableFuture<Void>> waiters, int attempt) {}

    private final Path journal;
    private final Path quarantine;
    private final AsyncExecutor durable;
    private final Logger logger;
    private final Runnable drainPause;
    private final Codec<R> codec;
    private final CompletableFuture<Void> finished = new CompletableFuture<>();
    private final Object lock = new Object();
    /** Guarded by {@link #lock}. */
    private final ArrayDeque<Runnable> operations = new ArrayDeque<>();
    /** Guarded by {@link #lock}: newest snapshot of each chunk not yet written. */
    private final Map<ContentBlockInstance.Chunk, Snapshot<R>> snapshots = new HashMap<>();
    /** Guarded by {@link #lock}. */
    private boolean draining;
    /** Guarded by {@link #lock}. */
    private boolean accepting = true;
    private final Set<ContentBlockInstance.Chunk> failing = ConcurrentHashMap.newKeySet();
    /** Chunks read from legacy schema whose one-time backup has not yet been taken. Durable thread only. */
    private final Set<ContentBlockInstance.Chunk> legacy = ConcurrentHashMap.newKeySet();
    /** Chunks written by newer schema: never overwritten. Durable thread only. */
    private final Set<ContentBlockInstance.Chunk> newer = ConcurrentHashMap.newKeySet();
    private final Map<String, String> diagnostics = new ConcurrentHashMap<>();
    private volatile Consumer<ContentBlockInstance.Chunk> beforeWrite = ignored -> {};
    private volatile Consumer<ContentBlockInstance.Chunk> beforeRead = ignored -> {};

    FileContentJournal(Path root, AsyncExecutor durable, Logger logger, Runnable drainPause, Codec<R> codec) {
        Path base = root.toAbsolutePath().normalize();
        this.journal = base.resolve("journal");
        this.quarantine = base.resolve("quarantine");
        this.durable = Objects.requireNonNull(durable, "durable executor");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.drainPause = Objects.requireNonNull(drainPause, "drain pause");
        this.codec = Objects.requireNonNull(codec, "codec");
    }

    CompletableFuture<Index> start() {
        FileContentJournal<?> previous = OWNERS.put(journal, this);
        CompletableFuture<Void> before = previous == null || previous == this
            ? CompletableFuture.completedFuture(null) : previous.retire();
        finished.whenComplete((ignored, error) -> OWNERS.remove(journal, this));
        CompletableFuture<Index> result = new CompletableFuture<>();
        before.whenComplete((ignored, error) -> {
            if (!enqueue(() -> {
                try { result.complete(index()); }
                catch (Exception failure) { result.completeExceptionally(failure); }
            })) result.completeExceptionally(closing());
        });
        return result;
    }

    CompletableFuture<Loaded<R>> load(ContentBlockInstance.Chunk chunk) {
        CompletableFuture<Loaded<R>> result = new CompletableFuture<>();
        if (!enqueue(() -> {
            beforeRead.accept(chunk);
            try { result.complete(read(chunk)); }
            catch (Exception failure) { result.completeExceptionally(failure); }
        })) result.completeExceptionally(closing());
        return result;
    }

    CompletableFuture<Void> retire() {
        boolean idle;
        synchronized (lock) {
            accepting = false;
            idle = !draining && operations.isEmpty();
        }
        if (idle) finished.complete(null);
        return finished;
    }

    CompletableFuture<Void> write(ContentBlockInstance.Chunk chunk, List<R> records) {
        CompletableFuture<Void> landed = new CompletableFuture<>();
        boolean schedule;
        synchronized (lock) {
            if (!accepting) return CompletableFuture.failedFuture(closing());
            Snapshot<R> queued = snapshots.get(chunk);
            List<CompletableFuture<Void>> waiters = new ArrayList<>(queued == null ? List.of() : queued.waiters());
            waiters.add(landed);
            snapshots.put(chunk, new Snapshot<>(List.copyOf(records), waiters, 1));
            if (queued == null) operations.add(() -> persistQueued(chunk));
            schedule = claimDrain();
        }
        if (schedule) submitDrain();
        return landed;
    }

    CompletableFuture<Void> evidence(ContentBlockInstance.Chunk chunk, UUID instanceId, String status,
                                     Supplier<JsonObject> body) {
        Path target = quarantine.resolve(chunk.worldId() + "_" + chunk.x() + "_" + chunk.z() + "." + instanceId + "." + status
            + ".json");
        CompletableFuture<Void> written = new CompletableFuture<>();
        if (!enqueue(() -> {
            try {
                if (!Files.exists(target)) {
                    Files.createDirectories(quarantine);
                    Files.writeString(target, CanonicalJson.serialize(body.get()), StandardCharsets.UTF_8);
                }
                written.complete(null);
            } catch (IOException | RuntimeException failure) {
                diagnostics.put(key(chunk) + "/" + instanceId, "evidence not written: " + message(failure));
                logger.warning("Could not write evidence of interrupted " + codec.subject() + " operation in chunk " + key(chunk)
                    + ": " + message(failure));
                written.completeExceptionally(failure);
            }
        })) written.completeExceptionally(closing());
        return written;
    }

    Set<ContentBlockInstance.Chunk> failing() { return Set.copyOf(failing); }

    Map<String, String> diagnostics() { return Map.copyOf(diagnostics); }

    Path file(ContentBlockInstance.Chunk chunk) {
        return journal.resolve(chunk.worldId().toString()).resolve(chunk.x() + "_" + chunk.z() + ".json");
    }

    Path legacyBackup(ContentBlockInstance.Chunk chunk) {
        Path target = file(chunk);
        return target.resolveSibling(target.getFileName() + ".schema-" + codec.legacySchema() + ".bak");
    }

    Path quarantineDirectory() { return quarantine; }

    JsonObject encode(ContentBlockInstance.Chunk chunk, List<R> records) {
        JsonObject root = new JsonObject();
        root.addProperty("schemaVersion", codec.currentSchema());
        root.addProperty("worldId", chunk.worldId().toString());
        root.addProperty("chunkX", chunk.x());
        root.addProperty("chunkZ", chunk.z());
        root.add("records", codec.encode(records));
        return root;
    }

    void beforeWrite(Consumer<ContentBlockInstance.Chunk> hook) {
        beforeWrite = Objects.requireNonNull(hook, "hook");
    }

    void beforeRead(Consumer<ContentBlockInstance.Chunk> hook) {
        beforeRead = Objects.requireNonNull(hook, "hook");
    }

    DrainResult drainForShutdown(Duration timeout) {
        retire();
        long deadline = System.nanoTime() + timeout.toNanos();
        while (busy() && System.nanoTime() < deadline) drainPause.run();
        Set<ContentBlockInstance.Chunk> outstanding = new HashSet<>(failing);
        boolean busy;
        synchronized (lock) {
            outstanding.addAll(snapshots.keySet());
            busy = draining || !operations.isEmpty();
        }
        return new DrainResult(outstanding.isEmpty() && !busy, busy, outstanding);
    }

    private boolean busy() {
        synchronized (lock) { return draining || !operations.isEmpty(); }
    }

    private boolean enqueue(Runnable operation) {
        boolean schedule;
        synchronized (lock) {
            if (!accepting) return false;
            operations.add(operation);
            schedule = claimDrain();
        }
        if (schedule) submitDrain();
        return true;
    }

    /** Under {@link #lock}: one drain at a time keeps every disk operation ordered. */
    private boolean claimDrain() {
        if (draining) return false;
        draining = true;
        return true;
    }

    private void submitDrain() {
        try {
            durable.execute(this::drain);
        } catch (RuntimeException rejected) {
            synchronized (lock) { draining = false; }
            diagnostics.put("journal", "durable executor refused work: " + message(rejected));
            logger.log(Level.WARNING, title(codec.subject()) + " journal could not schedule disk work", rejected);
        }
    }

    private void drain() {
        while (true) {
            Runnable next;
            boolean done;
            synchronized (lock) {
                next = operations.poll();
                done = next == null && !accepting;
                if (next == null) draining = false;
            }
            if (next == null) {
                if (done) finished.complete(null);
                return;
            }
            try {
                next.run();
            } catch (RuntimeException unexpected) {
                logger.log(Level.WARNING, title(codec.subject()) + " journal operation failed", unexpected);
            }
        }
    }

    private void persistQueued(ContentBlockInstance.Chunk chunk) {
        Snapshot<R> snapshot;
        synchronized (lock) { snapshot = snapshots.remove(chunk); }
        if (snapshot == null) return;
        try {
            beforeWrite.accept(chunk);
            persist(chunk, snapshot.records());
            failing.remove(chunk);
            diagnostics.remove(key(chunk));
            snapshot.waiters().forEach(waiter -> waiter.complete(null));
        } catch (Exception failure) {
            diagnostics.put(key(chunk), "write failed: " + message(failure));
            logger.warning("Could not write " + codec.subject() + " records of chunk " + key(chunk) + ": " + message(failure));
            if (snapshot.attempt() >= AUTOMATIC_WRITE_ATTEMPTS) {
                failing.add(chunk);
                logger.severe(title(codec.subject()) + " records of chunk " + key(chunk) + " could not be saved after "
                    + AUTOMATIC_WRITE_ATTEMPTS + " attempts; they exist only in memory: " + message(failure));
                snapshot.waiters().forEach(waiter -> waiter.completeExceptionally(failure));
                return;
            }
            synchronized (lock) {
                Snapshot<R> queued = snapshots.get(chunk);
                if (queued != null) {
                    List<CompletableFuture<Void>> waiters = new ArrayList<>(snapshot.waiters());
                    waiters.addAll(queued.waiters());
                    snapshots.put(chunk, new Snapshot<>(queued.records(), waiters, queued.attempt()));
                } else {
                    snapshots.put(chunk, new Snapshot<>(snapshot.records(), snapshot.waiters(), snapshot.attempt() + 1));
                    operations.add(() -> persistQueued(chunk));
                }
            }
        }
    }

    private void persist(ContentBlockInstance.Chunk chunk, List<R> records) throws IOException {
        if (newer.contains(chunk)) throw new IOException("its file was written by a newer schema and is never written over");
        Path target = file(chunk);
        Path backup = target.resolveSibling(target.getFileName() + ".bak");
        Path migrated = legacyBackup(chunk);
        if (records.isEmpty()) {
            Files.deleteIfExists(target);
            Files.deleteIfExists(backup);
            Files.deleteIfExists(migrated);
            legacy.remove(chunk);
            return;
        }
        if (legacy.contains(chunk)) {
            if (Files.exists(target) && !Files.exists(migrated)) Files.copy(target, migrated);
            legacy.remove(chunk);
        }
        Files.createDirectories(target.getParent());
        Path temporary = target.resolveSibling(target.getFileName() + ".tmp");
        byte[] bytes = CanonicalJson.serialize(encode(chunk, records)).getBytes(StandardCharsets.UTF_8);
        try (FileOutputStream out = new FileOutputStream(temporary.toFile())) {
            out.write(bytes);
            out.getFD().sync();
        }
        if (Files.exists(target)) Files.copy(target, backup, StandardCopyOption.REPLACE_EXISTING);
        try {
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private Index index() throws IOException {
        Files.createDirectories(journal);
        Set<ContentBlockInstance.Chunk> chunks = new HashSet<>();
        Map<ContentBlockInstance.Chunk, String> sentinels = new HashMap<>();
        List<Path> worlds;
        try (var listed = Files.list(journal)) { worlds = listed.filter(Files::isDirectory).toList(); }
        for (Path world : worlds) {
            UUID worldId;
            try {
                worldId = UUID.fromString(world.getFileName().toString());
            } catch (IllegalArgumentException notAWorld) {
                diagnostics.put(world.getFileName().toString(), "not a world directory");
                continue;
            }
            List<Path> files;
            try (var listed = Files.list(world)) { files = listed.filter(Files::isRegularFile).toList(); }
            for (Path file : files) {
                String name = file.getFileName().toString();
                if (name.endsWith(".json.tmp")) {
                    Files.createDirectories(quarantine);
                    Files.move(file, unique(worldId + "_" + name + ".interrupted-write"));
                    diagnostics.put(worldId + "/" + name, "interrupted-write");
                    logger.warning("Kept interrupted " + codec.subject() + " journal write as evidence: " + worldId + "/" + name);
                    continue;
                }
                Matcher sentinel = SENTINEL.matcher(name);
                if (sentinel.matches()) {
                    ContentBlockInstance.Chunk chunk = new ContentBlockInstance.Chunk(worldId,
                        Integer.parseInt(sentinel.group(1)), Integer.parseInt(sentinel.group(2)));
                    String reason = Files.readString(file, StandardCharsets.UTF_8).strip();
                    sentinels.put(chunk, "quarantined earlier: " + (reason.isEmpty() ? "unknown" : safe(reason)));
                    continue;
                }
                Matcher matcher = FILE.matcher(name);
                if (matcher.matches()) chunks.add(new ContentBlockInstance.Chunk(worldId,
                    Integer.parseInt(matcher.group(1)), Integer.parseInt(matcher.group(2))));
            }
        }
        chunks.removeAll(sentinels.keySet());
        return new Index(chunks, sentinels);
    }

    private Loaded<R> read(ContentBlockInstance.Chunk chunk) throws IOException {
        Path target = file(chunk);
        if (!Files.exists(target)) return new Loaded<>(List.of(), null);
        JsonObject root;
        try {
            root = JsonParser.parseString(Files.readString(target, StandardCharsets.UTF_8)).getAsJsonObject();
        } catch (RuntimeException malformed) {
            return quarantined(chunk, "malformed");
        }
        JsonElement version = root.get("schemaVersion");
        boolean number = version != null && version.isJsonPrimitive() && version.getAsJsonPrimitive().isNumber();
        if (number && version.getAsBigDecimal().compareTo(BigDecimal.valueOf(codec.currentSchema())) > 0) {
            String reason = "written by schema version " + version.getAsString() + ", newer than " + codec.currentSchema()
                + "; left in place";
            newer.add(chunk);
            diagnostics.put(key(chunk), reason);
            logger.warning(title(codec.subject()) + " records of chunk " + key(chunk) + " were " + reason);
            return new Loaded<>(List.of(), reason);
        }
        boolean older = number && version.getAsBigDecimal().compareTo(BigDecimal.valueOf(codec.legacySchema())) == 0;
        boolean current = number && version.getAsBigDecimal().compareTo(BigDecimal.valueOf(codec.currentSchema())) == 0;
        if (!older && !current) return quarantined(chunk, "unsupported-schema");
        List<R> decoded;
        try {
            if (!root.keySet().equals(FILE_FIELDS)) throw new IllegalArgumentException("unexpected fields");
            if (!chunk.worldId().toString().equals(root.get("worldId").getAsString())
                || root.get("chunkX").getAsInt() != chunk.x() || root.get("chunkZ").getAsInt() != chunk.z())
                throw new IllegalArgumentException("file names another chunk");
            JsonArray records = root.getAsJsonArray("records");
            if (records.size() > codec.maximumRecords()) throw new IllegalArgumentException("too many records");
            decoded = codec.decode(chunk, records, older);
        } catch (RuntimeException invalid) {
            return quarantined(chunk, "invalid-" + safe(message(invalid)));
        }
        if (older) legacy.add(chunk);
        return new Loaded<>(decoded, null);
    }

    private Loaded<R> quarantined(ContentBlockInstance.Chunk chunk, String reason) throws IOException {
        Path target = file(chunk);
        Path backup = target.resolveSibling(target.getFileName() + ".bak");
        Files.createDirectories(quarantine);
        Path sentinel = target.resolveSibling(target.getFileName() + ".quarantined");
        Files.writeString(sentinel, reason + "\n", StandardCharsets.UTF_8);
        String prefix = chunk.worldId() + "_" + chunk.x() + "_" + chunk.z() + ".json";
        Files.move(target, unique(prefix + "." + reason));
        if (Files.exists(backup)) Files.move(backup, unique(prefix + ".bak." + reason));
        Path migrated = legacyBackup(chunk);
        if (Files.exists(migrated)) Files.move(migrated, unique(prefix + ".schema-" + codec.legacySchema() + ".bak." + reason));
        diagnostics.put(key(chunk), "quarantined: " + reason);
        logger.warning("Quarantined " + codec.subject() + " records of chunk " + key(chunk) + ": " + reason);
        return new Loaded<>(List.of(), "quarantined: " + reason);
    }

    private Path unique(String name) {
        Path candidate = quarantine.resolve(name);
        for (int suffix = 1; Files.exists(candidate); suffix++) candidate = quarantine.resolve(name + "." + suffix);
        return candidate;
    }

    private IllegalStateException closing() {
        return new IllegalStateException(codec.subject() + " journal is closing");
    }

    private static String key(ContentBlockInstance.Chunk chunk) {
        return chunk.worldId() + "/" + chunk.x() + "_" + chunk.z();
    }

    private static String safe(String value) {
        String cleaned = value.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-");
        return cleaned.isBlank() ? "unknown" : cleaned.substring(0, Math.min(cleaned.length(), 60));
    }

    private static String title(String value) {
        return Character.toUpperCase(value.charAt(0)) + value.substring(1);
    }

    private static String message(Throwable failure) {
        return failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage();
    }
}
