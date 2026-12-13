package com.apeyron.theatron.module.map;

import com.apeyron.theatron.api.GatewayFrameCodec;
import com.apeyron.theatron.api.MapBatchDelivery;
import com.apeyron.theatron.api.MapViewportTransportLimits;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

/** Executes bounded viewport reads away from Paper's main and link callback threads. */
final class MapViewportRuntime implements AutoCloseable {
    private final MapProvider provider;
    private final BatchOutbound outbound;
    private final BiConsumer<String, JsonObject> controlOutbound;
    @FunctionalInterface
    interface BatchOutbound {
        boolean send(String replacementKey, List<String> frames, MapBatchDelivery delivery);
    }
    private final ExecutorService worker = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "theatron-map-viewport");
        thread.setDaemon(true);
        return thread;
    });
    private final ScheduledExecutorService leaseCleanup = Executors.newSingleThreadScheduledExecutor(runnable -> {
        Thread thread = new Thread(runnable, "theatron-map-lease-cleanup");
        thread.setDaemon(true);
        return thread;
    });
    private static final long LEASE_MS = 20_000;
    private static final long LEASE_CLEANUP_MS = 250;
    private static final int MAX_ACTIVE_LEASES = 16;
    private static final long MAX_TRANSPORT_BATCH_BYTES = MapViewportTransportLimits.MAX_BATCH_BYTES;
    private static final int MAX_TRANSPORT_FRAME_BYTES = MapViewportTransportLimits.MAX_FRAME_BYTES;
    private static final int MAX_DELIVERY_RETRIES = 1;
    private static final int MAX_REJECTION_REASON_LENGTH = 200;
    private final Map<String, ActiveViewport> leases = new ConcurrentHashMap<>();
    private final Map<String, ConsumerWork> workByConsumer = new ConcurrentHashMap<>();
    private final Object dispatchLock = new Object();
    private final ArrayDeque<String> pendingConsumers = new ArrayDeque<>();
    private boolean drainingWork;

    private static final class ConsumerWork {
        ActiveViewport requested;
        boolean queued;
        boolean running;
    }

    private static final class ActiveViewport {
        final String clientId;
        final String requestId;
        final int generation;
        final MapViewportQueryData query;
        volatile long expiresAt;
        volatile String fingerprint;
        volatile BuiltBatch pendingDelivery;
        volatile int deliveryRetries;

        ActiveViewport(
            String clientId, String requestId, int generation, MapViewportQueryData query
        ) {
            this.clientId = clientId;
            this.requestId = requestId;
            this.generation = generation;
            this.query = query;
            this.expiresAt = System.currentTimeMillis() + LEASE_MS;
        }
    }

    private static final class BuiltBatch {
        final String fingerprint;
        final List<String> frames;
        int attempt;
        boolean retryQueued;

        BuiltBatch(String fingerprint, List<String> frames) {
            this.fingerprint = fingerprint;
            this.frames = frames;
        }
    }

    MapViewportRuntime(
        MapProvider provider, BatchOutbound outbound, BiConsumer<String, JsonObject> controlOutbound
    ) {
        this.provider = provider;
        this.outbound = outbound;
        this.controlOutbound = controlOutbound;
        leaseCleanup.scheduleAtFixedRate(this::cleanupExpiredLeases,
            LEASE_CLEANUP_MS, LEASE_CLEANUP_MS, TimeUnit.MILLISECONDS);
    }

    void request(JsonObject payload) {
        final String clientId;
        final String requestId;
        final int generation;
        final String world;
        final MapViewportQueryData query;
        try {
            clientId = payload.get("clientId").getAsString();
            requestId = payload.get("requestId").getAsString();
            generation = payload.get("generation").getAsInt();
            world = payload.get("worldKey").getAsString();
            query = new MapViewportQueryData(
                world,
                payload.get("worldMinX").getAsDouble(),
                payload.get("worldMinZ").getAsDouble(),
                payload.get("worldMaxX").getAsDouble(),
                payload.get("worldMaxZ").getAsDouble(),
                payload.get("viewportWidthPx").getAsInt(),
                payload.get("viewportHeightPx").getAsInt());
        } catch (RuntimeException malformed) {
            return;
        }
        String key = leaseKey(world, clientId);
        ActiveViewport lease = leases.compute(key, (ignored, current) -> {
            if (current != null && current.generation > generation) return current;
            if (current != null && current.generation == generation
                && current.requestId.equals(requestId)) {
                current.expiresAt = System.currentTimeMillis() + LEASE_MS;
                return current;
            }
            return new ActiveViewport(clientId, requestId, generation, query);
        });
        long now = System.currentTimeMillis();
        leases.entrySet().removeIf(entry -> {
            if (entry.getValue().expiresAt > now) return false;
            discardWork(entry.getKey(), entry.getValue());
            return true;
        });
        while (leases.size() > MAX_ACTIVE_LEASES) {
            Map.Entry<String, ActiveViewport> oldest = leases.entrySet().stream()
                .min(java.util.Comparator.comparingLong(entry -> entry.getValue().expiresAt))
                .orElse(null);
            if (oldest == null) break;
            if (leases.remove(oldest.getKey(), oldest.getValue())) {
                discardWork(oldest.getKey(), oldest.getValue());
            }
        }
        if (leases.get(key) == lease && lease.generation == generation && lease.requestId.equals(requestId)) {
            schedule(key, lease);
        }
    }

    /** Renewal is metadata-only: it must never reread the provider or enqueue map bytes. */
    void renew(JsonObject payload) {
        try {
            String clientId = payload.get("clientId").getAsString();
            String requestId = payload.get("requestId").getAsString();
            int generation = payload.get("generation").getAsInt();
            String world = payload.get("worldKey").getAsString();
            ActiveViewport lease = leases.get(leaseKey(world, clientId));
            if (lease != null && lease.expiresAt > System.currentTimeMillis()
                && lease.generation == generation && lease.requestId.equals(requestId)) {
                lease.expiresAt = System.currentTimeMillis() + LEASE_MS;
            }
        } catch (RuntimeException ignored) {
            // Malformed renewals have no side effect and never cause a provider read.
        }
    }

    /** Called by the provider watcher; only intersecting, live consumers receive fresh snapshots. */
    void providerChanged(MapTileChangeData change) {
        long now = System.currentTimeMillis();
        for (Map.Entry<String, ActiveViewport> entry : leases.entrySet()) {
            ActiveViewport lease = entry.getValue();
            if (lease.expiresAt <= now) {
                if (leases.remove(entry.getKey(), lease)) discardWork(entry.getKey(), lease);
                continue;
            }
            if (lease.query.world().equals(change.world()) && intersects(lease.query, change)) {
                schedule(entry.getKey(), lease);
            }
        }
    }

    private void cleanupExpiredLeases() {
        long now = System.currentTimeMillis();
        leases.entrySet().removeIf(entry -> {
            if (entry.getValue().expiresAt > now) return false;
            discardWork(entry.getKey(), entry.getValue());
            return true;
        });
    }

    /** At most one queued or running provider job exists for each currently active consumer. */
    private void schedule(String key, ActiveViewport lease) {
        while (true) {
            ConsumerWork work = workByConsumer.computeIfAbsent(key, ignored -> new ConsumerWork());
            boolean enqueue = false;
            synchronized (work) {
                // An idle worker can remove itself while a new request is arriving. Retry against
                // the current map entry rather than enqueueing a detached ConsumerWork.
                if (workByConsumer.get(key) != work) continue;
                if (leases.get(key) != lease) return;
                if (work.requested == lease && (work.queued || work.running)) return;
                work.requested = lease;
                if (!work.queued && !work.running) {
                    work.queued = true;
                    enqueue = true;
                }
            }
            if (enqueue) enqueue(key);
            return;
        }
    }

    /** One dispatcher task drains a bounded set of active consumer keys, never an unbounded task queue. */
    private void enqueue(String key) {
        boolean start;
        synchronized (dispatchLock) {
            pendingConsumers.addLast(key);
            start = !drainingWork;
            if (start) drainingWork = true;
        }
        if (start) worker.execute(this::drainWork);
    }

    private void drainWork() {
        while (true) {
            String key;
            synchronized (dispatchLock) {
                key = pendingConsumers.pollFirst();
                if (key == null) {
                    drainingWork = false;
                    return;
                }
            }
            ConsumerWork work = workByConsumer.get(key);
            if (work == null) continue;
            ActiveViewport lease;
            synchronized (work) {
                if (!work.queued) continue;
                work.queued = false;
                work.running = true;
                lease = work.requested;
            }
            if (lease != null && leases.get(key) == lease) emit(key, lease);
            boolean enqueue = false;
            synchronized (work) {
                work.running = false;
                ActiveViewport replacement = work.requested;
                if (replacement != lease && replacement != null && leases.get(key) == replacement) {
                    work.queued = true;
                    enqueue = true;
                } else {
                    workByConsumer.remove(key, work);
                }
            }
            if (enqueue) enqueue(key);
        }
    }

    private void discardWork(String key, ActiveViewport lease) {
        ConsumerWork work = workByConsumer.get(key);
        if (work == null) return;
        boolean removePending = false;
        synchronized (work) {
            if (work.requested != lease) return;
            work.requested = null;
            if (!work.running) {
                removePending = work.queued;
                work.queued = false;
                workByConsumer.remove(key, work);
            }
        }
        if (removePending) {
            synchronized (dispatchLock) {
                pendingConsumers.removeFirstOccurrence(key);
            }
        }
    }

    private void emit(String key, ActiveViewport lease) {
        if (!current(key, lease)) return;
        final MapViewportData data;
        try {
            data = provider.viewport(lease.query);
        } catch (RuntimeException failure) {
            reject(key, lease, failure.getMessage());
            return;
        }
        if (data == null) {
            reject(key, lease, "map provider returned no viewport");
            return;
        }
        if (!current(key, lease)) return;
        String fingerprint = fingerprint(data);
        if (Objects.equals(fingerprint, lease.fingerprint)) return;
        JsonObject start = identity(lease);
        start.addProperty("expectedTiles", data.tiles().size());
        start.add("manifest", manifest(data.manifest()));
        List<String> frames = new ArrayList<>();
        frames.add(GatewayFrameCodec.encode("map.viewport.start", start));
        for (int index = 0; index < data.tiles().size(); index++) {
            JsonObject chunk = identity(lease);
            chunk.remove("worldKey");
            chunk.addProperty("index", index);
            chunk.add("tile", tile(data.tiles().get(index)));
            frames.add(GatewayFrameCodec.encode("map.viewport.tile", chunk));
        }
        if (!current(key, lease)) return;
        JsonObject complete = identity(lease);
        complete.addProperty("expectedTiles", data.tiles().size());
        frames.add(GatewayFrameCodec.encode("map.viewport.complete", complete));
        List<String> encoded = List.copyOf(frames);
        if (!fitsTransport(encoded)) {
            reject(key, lease, "viewport exceeds transport response limits");
            return;
        }
        BuiltBatch batch = new BuiltBatch(fingerprint, encoded);
        lease.pendingDelivery = batch;
        lease.deliveryRetries = 0;
        submitBuiltBatch(key, lease, batch);
    }

    /** Retry only the bytes the provider read already; this never re-enters {@link MapProvider#viewport}. */
    private void submitBuiltBatch(String key, ActiveViewport lease, BuiltBatch batch) {
        if (!current(key, lease) || lease.pendingDelivery != batch) return;
        final int attempt;
        synchronized (batch) {
            batch.retryQueued = false;
            attempt = ++batch.attempt;
        }
        boolean accepted = outbound.send(key, batch.frames, new MapBatchDelivery() {
            @Override public void accepted() {
                if (current(key, lease) && lease.pendingDelivery == batch && isAttempt(batch, attempt)) {
                    lease.fingerprint = batch.fingerprint;
                }
            }

            @Override public void discarded() {
                retryLostBatch(key, lease, batch, attempt);
            }

            @Override public void rejected(String reason) { retryLostBatch(key, lease, batch, attempt); }

            @Override public void sent() {
                if (current(key, lease) && lease.pendingDelivery == batch && isAttempt(batch, attempt)) {
                    lease.pendingDelivery = null;
                }
            }
        });
        if (!accepted) retryLostBatch(key, lease, batch, attempt);
    }

    private static boolean isAttempt(BuiltBatch batch, int attempt) {
        synchronized (batch) { return batch.attempt == attempt; }
    }

    private void retryLostBatch(String key, ActiveViewport lease, BuiltBatch batch, int attempt) {
        if (!current(key, lease) || lease.pendingDelivery != batch) return;
        synchronized (batch) {
            if (batch.attempt != attempt || batch.retryQueued) return;
            batch.retryQueued = true;
        }
        lease.fingerprint = null;
        if (lease.deliveryRetries++ >= MAX_DELIVERY_RETRIES) {
            lease.pendingDelivery = null;
            reject(key, lease, "map transport could not retain viewport");
            return;
        }
        worker.execute(() -> submitBuiltBatch(key, lease, batch));
    }

    private static boolean fitsTransport(List<String> frames) {
        long total = 0;
        for (String frame : frames) {
            long bytes = frame.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
            if (bytes > MAX_TRANSPORT_FRAME_BYTES) return false;
            total += bytes;
            if (total > MAX_TRANSPORT_BATCH_BYTES) return false;
        }
        return true;
    }

    private void reject(String key, ActiveViewport lease, String reason) {
        if (!current(key, lease)) return;
        leases.remove(key, lease);
        JsonObject rejected = identity(lease);
        rejected.addProperty("reason", rejectionReason(reason));
        controlOutbound.accept("map.viewport.rejected", rejected);
    }

    private static String rejectionReason(String reason) {
        if (reason == null || reason.isBlank()) return "map provider failed";
        return reason.length() <= MAX_REJECTION_REASON_LENGTH
            ? reason : reason.substring(0, MAX_REJECTION_REASON_LENGTH);
    }

    private boolean current(String key, ActiveViewport lease) {
        if (lease.expiresAt <= System.currentTimeMillis()) {
            if (leases.remove(key, lease)) discardWork(key, lease);
            return false;
        }
        return leases.get(key) == lease;
    }

    private static String leaseKey(String world, String clientId) {
        return world + "/" + clientId;
    }

    private static boolean intersects(MapViewportQueryData query, MapTileChangeData change) {
        return query.worldMinX() <= change.worldMaxX() && query.worldMaxX() >= change.worldMinX()
            && query.worldMinZ() <= change.worldMaxZ() && query.worldMaxZ() >= change.worldMinZ();
    }

    private static String fingerprint(MapViewportData data) {
        StringBuilder out = new StringBuilder().append(data.level()).append(':');
        for (MapTileData tile : data.tiles()) {
            out.append(tile.tx()).append('/').append(tile.ty()).append('@').append(tile.rev()).append(';');
        }
        return out.toString();
    }

    private static JsonObject identity(ActiveViewport lease) {
        JsonObject out = new JsonObject();
        out.addProperty("clientId", lease.clientId);
        out.addProperty("requestId", lease.requestId);
        out.addProperty("generation", lease.generation);
        out.addProperty("worldKey", lease.query.world());
        return out;
    }

    private static JsonObject manifest(MapManifestData value) {
        JsonArray levels = new JsonArray();
        value.levels().forEach(levels::add);
        JsonObject out = new JsonObject();
        out.addProperty("worldKey", value.world());
        out.addProperty("projection", "top-down-ortho");
        out.addProperty("tileSizePx", value.tileSizePx());
        out.addProperty("blocksPerTile", value.blocksPerTile());
        out.addProperty("imageFormat", value.imageFormat());
        out.add("levels", levels);
        out.addProperty("worldMinX", value.worldMinX());
        out.addProperty("worldMinZ", value.worldMinZ());
        out.addProperty("worldMaxX", value.worldMaxX());
        out.addProperty("worldMaxZ", value.worldMaxZ());
        return out;
    }

    private static JsonObject tile(MapTileData value) {
        JsonObject out = new JsonObject();
        out.addProperty("worldKey", value.world());
        out.addProperty("level", value.level());
        out.addProperty("tx", value.tx());
        out.addProperty("ty", value.ty());
        out.addProperty("worldMinX", value.worldMinX());
        out.addProperty("worldMinZ", value.worldMinZ());
        out.addProperty("worldMaxX", value.worldMaxX());
        out.addProperty("worldMaxZ", value.worldMaxZ());
        out.addProperty("rev", value.rev());
        out.addProperty("bytes", value.base64Bytes());
        return out;
    }

    @Override
    public void close() {
        leases.clear();
        workByConsumer.clear();
        synchronized (dispatchLock) {
            pendingConsumers.clear();
        }
        leaseCleanup.shutdownNow();
        worker.shutdownNow();
    }
}
