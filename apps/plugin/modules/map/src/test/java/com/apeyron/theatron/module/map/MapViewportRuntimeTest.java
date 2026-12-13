package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.MapBatchDelivery;
import com.google.gson.JsonParser;
import com.google.gson.JsonObject;
import java.lang.reflect.Field;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

final class MapViewportRuntimeTest {
    @Test
    void renewExtendsTheLeaseWithoutReadingTheProviderOrSendingTileBytes() throws Exception {
        StubProvider provider = new StubProvider(new AtomicReference<>());
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = runtime(provider, batches, new CopyOnWriteArrayList<>());
        JsonObject request = request();
        try {
            runtime.request(request);
            assertTrue(awaitBatches(batches, 1));
            runtime.renew(request);
            Thread.sleep(150);
            assertEquals(1, provider.calls.get());
            assertEquals(1, batches.size());
            assertFalse(batches.get(0).isEmpty());
        } finally {
            runtime.close();
        }
    }

    @Test
    void resolvesAndChunksAViewportOffTheCallingThread() throws Exception {
        Thread caller = Thread.currentThread();
        AtomicReference<Thread> providerThread = new AtomicReference<>();
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapProvider provider = new StubProvider(providerThread);
        MapViewportRuntime runtime = runtime(provider, batches, new CopyOnWriteArrayList<>());
        JsonObject request = request();

        try {
            runtime.request(request);
            assertTrue(awaitBatches(batches, 1));
            assertNotEquals(caller, providerThread.get());
            assertEquals("theatron-map-viewport", providerThread.get().getName());
            assertEquals(List.of(
                "map.viewport.start", "map.viewport.tile", "map.viewport.complete"),
                frameTypes(batches.get(0)));
        } finally {
            runtime.close();
        }
    }

    @Test
    void sendsOneCompleteBatchForTheViewportConsumer() throws Exception {
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        List<String> keys = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = new MapViewportRuntime(new StubProvider(new AtomicReference<>()),
            (key, frames, delivery) -> {
                keys.add(key);
                batches.add(frames);
                delivery.accepted();
                return true;
            }, (type, payload) -> { });
        try {
            runtime.request(request());
            assertTrue(awaitBatches(batches, 1));
            assertEquals(List.of("world/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"), keys);
            assertEquals(List.of("map.viewport.start", "map.viewport.tile", "map.viewport.complete"),
                frameTypes(batches.get(0)));
        } finally {
            runtime.close();
        }
    }

    @Test
    void duplicateRequestsShareOneReplaceableProviderJob() throws Exception {
        BlockingProvider provider = new BlockingProvider();
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = runtime(provider, batches, new CopyOnWriteArrayList<>());
        try {
            for (int index = 0; index < 20; index++) runtime.request(request());
            assertTrue(provider.started.await(3, TimeUnit.SECONDS));
            provider.release.countDown();
            assertTrue(awaitBatches(batches, 1));
            assertEquals(1, provider.calls.get());
        } finally {
            runtime.close();
        }
    }

    @Test
    void evictedConsumersDoNotRetainOrQueueProviderWork() throws Exception {
        BlockingProvider provider = new BlockingProvider();
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = runtime(provider, batches, new CopyOnWriteArrayList<>());
        try {
            JsonObject anchor = request("anchor", 0);
            runtime.request(anchor);
            assertTrue(provider.started.await(3, TimeUnit.SECONDS));
            pinLeaseExpiry(runtime, "world/anchor", Long.MAX_VALUE);
            for (int index = 0; index < 24; index++) {
                runtime.request(request("consumer-" + index, index + 1));
            }

            assertEquals(16, retainedEntries(runtime, "leases"));
            assertEquals(16, retainedEntries(runtime, "workByConsumer"));

            provider.release.countDown();
            assertTrue(awaitBatches(batches, 16));
            assertEquals(16, provider.calls.get());
            assertEquals(0, retainedEntries(runtime, "workByConsumer"));
        } finally {
            runtime.close();
        }
    }

    @Test
    void providerFailureSendsARejectionAsControlTraffic() throws Exception {
        List<JsonObject> rejections = new CopyOnWriteArrayList<>();
        List<String> types = new CopyOnWriteArrayList<>();
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = new MapViewportRuntime(new FailingProvider(),
            (key, frames, delivery) -> {
                batches.add(frames);
                delivery.accepted();
                return true;
            }, (type, payload) -> {
                types.add(type);
                rejections.add(payload);
            });
        try {
            runtime.request(request());
            assertTrue(awaitRejections(rejections, 1));
            assertEquals(List.of("map.viewport.rejected"), types);
            assertTrue(batches.isEmpty());
            assertEquals("11111111-2222-4333-8444-555555555555",
                rejections.get(0).get("requestId").getAsString());
        } finally {
            runtime.close();
        }
    }

    @Test
    void retriesAnEvictedAcceptedBatchWithoutRereadingTheProvider() throws Exception {
        StubProvider provider = new StubProvider(new AtomicReference<>());
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        AtomicReference<MapBatchDelivery> delivery = new AtomicReference<>();
        MapViewportRuntime runtime = new MapViewportRuntime(provider, (key, frames, outcome) -> {
            batches.add(frames);
            delivery.set(outcome);
            outcome.accepted();
            return true;
        }, (type, payload) -> { });
        try {
            runtime.request(request());
            assertTrue(awaitBatches(batches, 1));
            delivery.get().discarded();
            assertTrue(awaitBatches(batches, 2));
            assertEquals(1, provider.calls.get());
            assertEquals(batches.get(0), batches.get(1));
        } finally {
            runtime.close();
        }
    }

    @Test
    void releasesAfterASecondEvictionExhaustsTheSameImmutableBatch() throws Exception {
        StubProvider provider = new StubProvider(new AtomicReference<>());
        List<MapBatchDelivery> deliveries = new CopyOnWriteArrayList<>();
        List<JsonObject> rejections = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = new MapViewportRuntime(provider, (key, frames, delivery) -> {
            deliveries.add(delivery);
            delivery.accepted();
            return true;
        }, (type, payload) -> rejections.add(payload));
        try {
            runtime.request(request());
            assertTrue(awaitDeliveries(deliveries, 1));
            deliveries.get(0).discarded();
            assertTrue(awaitDeliveries(deliveries, 2));
            deliveries.get(1).discarded();
            assertTrue(awaitRejections(rejections, 1));
            assertEquals(1, provider.calls.get());
            assertEquals(0, retainedEntries(runtime, "leases"));

            runtime.request(request());
            assertTrue(awaitDeliveries(deliveries, 3));
            assertEquals(2, provider.calls.get(), "the exhausted fingerprint is eligible to rebuild");
        } finally {
            runtime.close();
        }
    }

    @Test
    void retriesARejectedPreEnqueueBatchWithoutRereadingThenReleasesItOnExhaustion() throws Exception {
        StubProvider provider = new StubProvider(new AtomicReference<>());
        AtomicLong attempts = new AtomicLong();
        List<JsonObject> rejections = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = new MapViewportRuntime(provider, (key, frames, delivery) -> {
            attempts.incrementAndGet();
            return false;
        }, (type, payload) -> rejections.add(payload));
        try {
            runtime.request(request());
            assertTrue(awaitAttempts(attempts, 2));
            assertTrue(awaitRejections(rejections, 1));
            assertEquals(1, provider.calls.get(), "retries retain the immutable encoded response");
            assertEquals(0, retainedEntries(runtime, "leases"));
            assertEquals("11111111-2222-4333-8444-555555555555",
                rejections.get(0).get("requestId").getAsString());

            runtime.request(request());
            assertTrue(awaitAttempts(attempts, 4));
            assertEquals(2, provider.calls.get(), "a later request is retryable after exhaustion");
        } finally {
            runtime.close();
        }
    }

    @Test
    void releasesTheEncodedBatchOnlyAfterTheFinalFrameIsSent() throws Exception {
        StubProvider provider = new StubProvider(new AtomicReference<>());
        AtomicReference<MapBatchDelivery> submitted = new AtomicReference<>();
        CountDownLatch delivered = new CountDownLatch(1);
        MapViewportRuntime runtime = new MapViewportRuntime(provider, (key, frames, delivery) -> {
            delivery.accepted();
            submitted.set(delivery);
            delivered.countDown();
            return true;
        }, (type, payload) -> { });
        try {
            runtime.request(request());
            assertTrue(delivered.await(3, TimeUnit.SECONDS));
            assertTrue(awaitLeasePendingDelivery(
                runtime, "world/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", true));
            submitted.get().sent();
            assertTrue(awaitLeasePendingDelivery(runtime, "world/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", false));
            assertEquals(1, provider.calls.get());
        } finally {
            runtime.close();
        }
    }

    @Test
    void rejectsAnActuallyOversizedEncodedRuntimeResponseBeforeQueueingIt() throws Exception {
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        List<JsonObject> rejections = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = new MapViewportRuntime(new OversizedProvider(), (key, frames, delivery) -> {
            batches.add(frames);
            delivery.accepted();
            return true;
        }, (type, payload) -> rejections.add(payload));
        try {
            runtime.request(request());
            assertTrue(awaitRejections(rejections, 1));
            assertTrue(batches.isEmpty());
            assertTrue(rejections.get(0).get("reason").getAsString().contains("transport"));
        } finally {
            runtime.close();
        }
    }

    @Test
    void encodesTheFullProviderLimitInsideOneTransportBatch() throws Exception {
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = runtime(new ProviderLimitProvider(), batches,
            new CopyOnWriteArrayList<>());
        try {
            runtime.request(request());
            assertTrue(awaitBatches(batches, 1));
            assertEquals(258, batches.get(0).size());
            assertEquals(List.of("map.viewport.start", "map.viewport.tile", "map.viewport.tile"),
                frameTypes(batches.get(0).subList(0, 3)));
            assertEquals("map.viewport.complete", frameTypes(batches.get(0)).get(257));
            long terrainCharacters = batches.get(0).subList(1, 257).stream()
                .mapToLong(frame -> JsonParser.parseString(frame).getAsJsonObject()
                    .getAsJsonObject("payload").getAsJsonObject("tile")
                    .get("bytes").getAsString().length())
                .sum();
            long encodedBatchBytes = batches.get(0).stream()
                .mapToLong(frame -> frame.getBytes(java.nio.charset.StandardCharsets.UTF_8).length)
                .sum();
            assertEquals(1_800_000, terrainCharacters);
            assertTrue(encodedBatchBytes <= 2L * 1024 * 1024,
                "the full JSON envelope remains inside the 2 MiB transport batch");
        } finally {
            runtime.close();
        }
    }

    @Test
    void refreshesOnlyAnIntersectingActiveViewportAndSuppressesUnchangedSnapshots() throws Exception {
        StubProvider provider = new StubProvider(new AtomicReference<>());
        List<List<String>> batches = new CopyOnWriteArrayList<>();
        MapViewportRuntime runtime = runtime(provider, batches, new CopyOnWriteArrayList<>());
        try {
            runtime.request(request());
            assertTrue(awaitBatches(batches, 1));

            provider.revision.incrementAndGet();
            runtime.providerChanged(new MapTileChangeData("world", 0, -128, 127, -1));
            assertTrue(awaitBatches(batches, 2));

            runtime.providerChanged(new MapTileChangeData("world", 20_000, 20_000, 20_127, 20_127));
            Thread.sleep(100);
            assertEquals(2, batches.size());

            runtime.providerChanged(new MapTileChangeData("world", 0, -128, 127, -1));
            Thread.sleep(100);
            assertEquals(2, batches.size());
        } finally {
            runtime.close();
        }
    }

    @Test
    void removesExpiredLeasesWithoutAwaitingAnotherRequestOrProviderEvent() throws Exception {
        MapViewportRuntime runtime = runtime(new StubProvider(new AtomicReference<>()),
            new CopyOnWriteArrayList<>(), new CopyOnWriteArrayList<>());
        try {
            runtime.request(request());
            pinLeaseExpiry(runtime, "world/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", 0);

            assertTrue(awaitNoLeases(runtime));
        } finally {
            runtime.close();
        }
    }

    private static MapViewportRuntime runtime(
        MapProvider provider, List<List<String>> batches, List<JsonObject> controls
    ) {
        return new MapViewportRuntime(provider, (key, frames, delivery) -> {
            batches.add(frames);
            delivery.accepted();
            return true;
        },
            (type, payload) -> controls.add(payload));
    }

    private static List<String> frameTypes(List<String> frames) {
        return frames.stream().map(frame -> JsonParser.parseString(frame).getAsJsonObject()
            .get("type").getAsString()).toList();
    }

    private static JsonObject request() {
        return request("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "11111111-2222-4333-8444-555555555555", 3);
    }

    private static JsonObject request(String clientId, int generation) {
        return request(clientId, "request-" + generation, generation);
    }

    private static JsonObject request(String clientId, String requestId, int generation) {
        JsonObject request = new JsonObject();
        request.addProperty("clientId", clientId);
        request.addProperty("requestId", requestId);
        request.addProperty("generation", generation);
        request.addProperty("worldKey", "world");
        request.addProperty("worldMinX", 0);
        request.addProperty("worldMinZ", -128);
        request.addProperty("worldMaxX", 127);
        request.addProperty("worldMaxZ", -1);
        request.addProperty("viewportWidthPx", 800);
        request.addProperty("viewportHeightPx", 600);
        return request;
    }

    private static int retainedEntries(MapViewportRuntime runtime, String fieldName) throws Exception {
        Field field = MapViewportRuntime.class.getDeclaredField(fieldName);
        field.setAccessible(true);
        return ((Map<?, ?>) field.get(runtime)).size();
    }

    private static void pinLeaseExpiry(MapViewportRuntime runtime, String key, long expiresAt) throws Exception {
        Field leasesField = MapViewportRuntime.class.getDeclaredField("leases");
        leasesField.setAccessible(true);
        Object lease = ((Map<?, ?>) leasesField.get(runtime)).get(key);
        Field expiryField = lease.getClass().getDeclaredField("expiresAt");
        expiryField.setAccessible(true);
        expiryField.setLong(lease, expiresAt);
    }

    private static boolean awaitBatches(List<List<String>> batches, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (batches.size() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitRejections(List<JsonObject> rejections, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (rejections.size() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitAttempts(AtomicLong attempts, long expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (attempts.get() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitDeliveries(List<MapBatchDelivery> deliveries, int expected)
        throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (deliveries.size() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitLeasePendingDelivery(
        MapViewportRuntime runtime, String key, boolean expected
    ) throws Exception {
        Field leasesField = MapViewportRuntime.class.getDeclaredField("leases");
        leasesField.setAccessible(true);
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            Object lease = ((Map<?, ?>) leasesField.get(runtime)).get(key);
            if (lease != null) {
                Field pending = lease.getClass().getDeclaredField("pendingDelivery");
                pending.setAccessible(true);
                if ((pending.get(lease) != null) == expected) return true;
            }
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitNoLeases(MapViewportRuntime runtime) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (retainedEntries(runtime, "leases") == 0) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static class StubProvider implements MapProvider {
        private final AtomicReference<Thread> providerThread;
        private final AtomicLong revision = new AtomicLong(1);
        final AtomicLong calls = new AtomicLong();
        StubProvider(AtomicReference<Thread> providerThread) { this.providerThread = providerThread; }
        @Override public boolean isAvailable() { return true; }
        @Override public String describe() { return "stub"; }
        @Override public List<String> mappedWorlds() { return List.of("world"); }
        @Override public MapManifestData manifest(String world) { return null; }
        @Override public Path tilesDir(String world) { return null; }
        @Override public MapTileData readTile(String world, Path file) { return null; }
        @Override public MapViewportData viewport(MapViewportQueryData query) {
            calls.incrementAndGet();
            providerThread.set(Thread.currentThread());
            MapManifestData manifest = new MapManifestData(
                query.world(), 128, 128, "jpg", List.of(0), 0, -128, 127, -1);
            MapTileData tile = new MapTileData(
                query.world(), 0, 0, 0, 0, -128, 127, -1, revision.get(), "dGVycmFpbg==");
            return new MapViewportData(manifest, 0, List.of(tile));
        }
        @Override public void triggerRender(
            String world, int minX, int minY, int minZ, int maxX, int maxY, int maxZ
        ) {}
    }

    private static final class BlockingProvider extends StubProvider {
        final CountDownLatch started = new CountDownLatch(1);
        final CountDownLatch release = new CountDownLatch(1);
        BlockingProvider() { super(new AtomicReference<>()); }
        @Override public MapViewportData viewport(MapViewportQueryData query) {
            started.countDown();
            try {
                release.await(3, TimeUnit.SECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(interrupted);
            }
            return super.viewport(query);
        }
    }

    private static final class FailingProvider extends StubProvider {
        FailingProvider() { super(new AtomicReference<>()); }
        @Override public MapViewportData viewport(MapViewportQueryData query) {
            throw new IllegalStateException("Dynmap unavailable");
        }
    }

    private static class ProviderLimitProvider extends StubProvider {
        ProviderLimitProvider() { super(new AtomicReference<>()); }
        @Override public MapViewportData viewport(MapViewportQueryData query) {
            calls.incrementAndGet();
            MapManifestData manifest = new MapManifestData(
                query.world(), 128, 128, "jpg", List.of(0), 0, -128, 127, -1);
            List<MapTileData> tiles = java.util.stream.IntStream.range(0, 256)
                .mapToObj(index -> new MapTileData(
                    query.world(), 0, index, 0, 0, -128, 127, -1, 1,
                    "A".repeat(7_031 + (index < 64 ? 1 : 0))))
                .toList();
            return new MapViewportData(manifest, 0, tiles);
        }
    }

    private static final class OversizedProvider extends ProviderLimitProvider {
        @Override public MapViewportData viewport(MapViewportQueryData query) {
            calls.incrementAndGet();
            MapManifestData manifest = new MapManifestData(
                query.world(), 128, 128, "jpg", List.of(0), 0, -128, 127, -1);
            List<MapTileData> tiles = java.util.stream.IntStream.range(0, 20)
                .mapToObj(index -> new MapTileData(
                    query.world(), 0, index, 0, 0, -128, 127, -1, 1,
                    "A".repeat(110 * 1024)))
                .toList();
            return new MapViewportData(manifest, 0, tiles);
        }
    }
}
