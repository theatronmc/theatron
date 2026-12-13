package com.apeyron.theatron.plugin.link;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonObject;
import java.lang.reflect.Field;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;

final class LinkClientMapQueueTest {
    @Test
    void replacesAQueuedViewportAsOneAtomicBatch() throws Exception {
        try (Harness harness = new Harness("hold")) {
            harness.client.send("hold");
            assertTrue(harness.socket.await("hold"));

            harness.client.sendMapBatch("world/client", List.of(
                "old/start", "old/tile", "old/complete"));
            harness.client.sendMapBatch("world/client", List.of(
                "new/start", "new/tile", "new/complete"));

            harness.socket.release("hold");
            assertTrue(harness.socket.awaitSent(4));
            List<String> drainedMapFrames = harness.socket.sent().subList(1, 4);
            assertEquals(List.of("new/start", "new/tile", "new/complete"), drainedMapFrames);
            assertFalse(drainedMapFrames.stream().anyMatch(frame -> frame.startsWith("old/")));
        }
    }

    @Test
    void pressureEvictsTheOldestQueuedViewportAsAWholeBatch() throws Exception {
        try (Harness harness = new Harness("hold")) {
            harness.client.send("hold");
            assertTrue(harness.socket.await("hold"));
            for (int index = 0; index < 17; index++) {
                harness.client.sendMapBatch("world/client-" + index, List.of(
                    "batch-" + index + "/start",
                    "batch-" + index + "/tile",
                    "batch-" + index + "/complete"));
            }

            harness.socket.release("hold");
            assertTrue(harness.socket.awaitSent(49));
            List<String> drainedMapFrames = harness.socket.sent().subList(1, 49);
            assertFalse(drainedMapFrames.stream().anyMatch(frame -> frame.startsWith("batch-0/")));
            assertEquals(List.of("batch-1/start", "batch-1/tile", "batch-1/complete"),
                drainedMapFrames.subList(0, 3));
            assertEquals(List.of("batch-16/start", "batch-16/tile", "batch-16/complete"),
                drainedMapFrames.subList(45, 48));
        }
    }

    @Test
    void choosesControlTrafficBeforeEveryNextMapFrame() throws Exception {
        try (Harness harness = new Harness("hold", "map/start")) {
            harness.client.send("hold");
            assertTrue(harness.socket.await("hold"));
            harness.client.sendMapBatch("world/client", List.of(
                "map/start", "map/tile", "map/complete"));
            harness.socket.release("hold");
            assertTrue(harness.socket.await("map/start"));

            harness.client.send("control");
            harness.socket.release("map/start");
            assertTrue(harness.socket.awaitSent(5));

            assertEquals("control", harness.socket.sent().get(2));
            assertEquals(List.of("map/tile", "map/complete"), harness.socket.sent().subList(3, 5));
        }
    }

    @Test
    void rejectsOneOversizedMapBatchBeforeItCanEnterTheQueue() throws Exception {
        try (Harness harness = new Harness("hold")) {
            harness.client.send("hold");
            assertTrue(harness.socket.await("hold"));
            List<String> events = new CopyOnWriteArrayList<>();
            assertFalse(harness.client.sendMapBatch("world/client", List.of("x".repeat(3 * 1024 * 1024)),
                new LinkClient.MapBatchDelivery() {
                    @Override public void accepted() { events.add("accepted"); }
                    @Override public void discarded() { events.add("discarded"); }
                    @Override public void rejected(String reason) { events.add("rejected:" + reason); }
                }));
            harness.socket.release("hold");

            Thread.sleep(100);
            assertEquals(List.of("hold"), harness.socket.sent());
            assertTrue(awaitEvents(events, 1));
            assertEquals(List.of("rejected:map viewport exceeds transport limit"), events);
        }
    }

    @Test
    void acceptsOneProviderLimitResponseAndReportsItsQueuedEviction() throws Exception {
        try (Harness harness = new Harness("hold")) {
            harness.client.send("hold");
            assertTrue(harness.socket.await("hold"));
            AtomicInteger accepted = new AtomicInteger();
            AtomicInteger discarded = new AtomicInteger();
            List<String> events = new CopyOnWriteArrayList<>();
            List<String> providerLimit = providerLimitFrames();

            assertTrue(harness.client.sendMapBatch("world/first", providerLimit,
                new LinkClient.MapBatchDelivery() {
                    @Override public void accepted() { accepted.incrementAndGet(); events.add("accepted"); }
                    @Override public void discarded() { discarded.incrementAndGet(); events.add("discarded"); }
                }));
            assertTrue(awaitCount(accepted, 1));

            for (int index = 0; index < 16; index++) {
                assertTrue(harness.client.sendMapBatch("world/other-" + index, providerLimit,
                    LinkClient.MapBatchDelivery.noop()));
            }
            assertTrue(awaitCount(discarded, 1),
                "the oldest complete response reports queue eviction");
            assertEquals(List.of("accepted", "discarded"), events,
                "the first response cannot be discarded before its queue acceptance is observed");
        }
    }

    @Test
    void serializesAcceptedBeforeSentForOneBatch() throws Exception {
        try (Harness harness = new Harness()) {
            List<String> events = new CopyOnWriteArrayList<>();
            assertTrue(harness.client.sendMapBatch("world/client", List.of("batch"),
                new LinkClient.MapBatchDelivery() {
                    @Override public void accepted() { events.add("accepted"); }
                    @Override public void discarded() { events.add("discarded"); }
                    @Override public void sent() { events.add("sent"); }
                    @Override public void rejected(String reason) { events.add("rejected:" + reason); }
                }));
            assertTrue(harness.socket.awaitSent(1));
            assertTrue(awaitEvents(events, 2));
            assertEquals(List.of("accepted", "sent"), events);
        }
    }

    @Test
    void writerFailureMidBatchDiscardsItWithoutClaimingPartialSuccess() throws Exception {
        try (Harness harness = new Harness()) {
            harness.socket.fail("batch/tile");
            List<String> events = new CopyOnWriteArrayList<>();
            assertTrue(harness.client.sendMapBatch("world/client", List.of(
                "batch/start", "batch/tile", "batch/complete"), new LinkClient.MapBatchDelivery() {
                    @Override public void accepted() { events.add("accepted"); }
                    @Override public void discarded() { events.add("discarded"); }
                    @Override public void sent() { events.add("sent"); }
                }));
            assertTrue(harness.socket.awaitSent(2));
            assertTrue(awaitEvents(events, 2));
            assertEquals(List.of("accepted", "discarded"), events);
            assertFalse(harness.socket.sent().contains("batch/complete"));
        }
    }

    @Test
    void concurrentReplacementRecordsAcceptedBeforeDiscardedWithoutWaitingForAcceptance() throws Exception {
        try (Harness harness = new Harness("hold")) {
            harness.client.send("hold");
            assertTrue(harness.socket.await("hold"));
            CountDownLatch acceptedStarted = new CountDownLatch(1);
            CountDownLatch releaseAccepted = new CountDownLatch(1);
            List<String> events = new CopyOnWriteArrayList<>();
            Thread producerA = new Thread(() -> harness.client.sendMapBatch("world/client", List.of("old"),
                new LinkClient.MapBatchDelivery() {
                    @Override public void accepted() {
                        acceptedStarted.countDown();
                        try { releaseAccepted.await(3, TimeUnit.SECONDS); }
                        catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
                        events.add("accepted");
                    }
                    @Override public void discarded() { events.add("discarded"); }
                }));
            producerA.start();
            assertTrue(acceptedStarted.await(3, TimeUnit.SECONDS));

            Thread producerB = new Thread(() -> harness.client.sendMapBatch(
                "world/client", List.of("new"), LinkClient.MapBatchDelivery.noop()));
            producerB.start();
            producerB.join(3_000);
            assertFalse(producerB.isAlive(), "the blocked callback did not hold the queue lock");
            releaseAccepted.countDown();
            producerA.join(3_000);
            assertFalse(producerA.isAlive());
            assertEquals(List.of("accepted", "discarded"), events);
        }
    }

    private static boolean awaitEvents(List<String> events, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (events.size() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitCount(AtomicInteger value, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (value.get() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static List<String> providerLimitFrames() {
        return java.util.stream.IntStream.range(0, 16)
            .mapToObj(index -> "tile-" + index + "/" + "x".repeat(110 * 1024))
            .toList();
    }

    private static final class Harness implements AutoCloseable {
        final LinkClient client;
        final RecordingWebSocket socket;

        Harness(String... blockedFrames) throws Exception {
            client = new LinkClient(
                Logger.getLogger("test"), new LinkConfig("http://127.0.0.1:1"), emptyMetrics(),
                new ServerCredential(), () -> "0.2.0", () -> "1.21.8", () -> "Paper",
                Optional::empty, LinkClientMapQueueTest::ignoreFrame, (state, error, name) -> { });
            socket = new RecordingWebSocket(blockedFrames);
            Field socketField = LinkClient.class.getDeclaredField("socket");
            socketField.setAccessible(true);
            socketField.set(client, socket);
        }

        @Override public void close() { client.stop(); }
    }

    private static final class RecordingWebSocket implements WebSocket {
        private final List<String> sent = new CopyOnWriteArrayList<>();
        private final java.util.concurrent.ConcurrentHashMap<String, CompletableFuture<WebSocket>> gates =
            new java.util.concurrent.ConcurrentHashMap<>();
        private final java.util.concurrent.ConcurrentHashMap<String, CountDownLatch> observed =
            new java.util.concurrent.ConcurrentHashMap<>();

        RecordingWebSocket(String... blockedFrames) {
            for (String frame : blockedFrames) {
                gates.put(frame, new CompletableFuture<>());
                observed.put(frame, new CountDownLatch(1));
            }
        }

        List<String> sent() { return sent; }
        boolean await(String frame) throws InterruptedException {
            return observed.get(frame).await(3, TimeUnit.SECONDS);
        }
        boolean awaitSent(int count) throws InterruptedException {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (System.nanoTime() < deadline) {
                if (sent.size() >= count) return true;
                Thread.sleep(10);
            }
            return false;
        }
        void release(String frame) { gates.get(frame).complete(this); }
        void fail(String frame) {
            CompletableFuture<WebSocket> failed = new CompletableFuture<>();
            failed.completeExceptionally(new IllegalStateException("writer failed"));
            gates.put(frame, failed);
        }

        @Override public CompletableFuture<WebSocket> sendText(CharSequence data, boolean last) {
            String frame = data.toString();
            sent.add(frame);
            CountDownLatch latch = observed.get(frame);
            if (latch != null) latch.countDown();
            return gates.getOrDefault(frame, CompletableFuture.completedFuture(this));
        }
        @Override public CompletableFuture<WebSocket> sendBinary(ByteBuffer data, boolean last) {
            return CompletableFuture.completedFuture(this);
        }
        @Override public CompletableFuture<WebSocket> sendPing(ByteBuffer message) {
            return CompletableFuture.completedFuture(this);
        }
        @Override public CompletableFuture<WebSocket> sendPong(ByteBuffer message) {
            return CompletableFuture.completedFuture(this);
        }
        @Override public CompletableFuture<WebSocket> sendClose(int statusCode, String reason) {
            return CompletableFuture.completedFuture(this);
        }
        @Override public void request(long n) { }
        @Override public String getSubprotocol() { return ""; }
        @Override public boolean isOutputClosed() { return false; }
        @Override public boolean isInputClosed() { return false; }
        @Override public void abort() { }
    }

    private static void ignoreFrame(String type, JsonObject payload) { }
    private static ServerMetrics emptyMetrics() {
        return new ServerMetrics() {
            @Override public int onlinePlayers() { return 0; }
            @Override public double tps() { return 0; }
            @Override public long heapUsedMb() { return 0; }
            @Override public long heapMaxMb() { return 0; }
        };
    }
}
