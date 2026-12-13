package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;
import com.apeyron.theatron.api.world.WorldMapCatalog;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class MapSyncThreadingTest {
    @Test
    void observesOnlyCatalogStateOnTheDedicatedWorker(@TempDir Path tiles) throws Exception {
        Files.writeString(tiles.resolve("0_0.png"), "tile");
        Thread current = Thread.currentThread();
        StubProvider provider = new StubProvider(tiles);
        List<WorldMapCatalog.Snapshot> snapshots = new CopyOnWriteArrayList<>();
        MapSync sync = new MapSync(
            Logger.getAnonymousLogger(), provider, new MapCatalog(), snapshots::add);

        sync.start();
        sync.resync();
        try {
            assertTrue(provider.observed.await(3, TimeUnit.SECONDS));
            assertEquals("theatron-map-sync", provider.observationThread.get().getName());
            assertNotEquals(current, provider.observationThread.get());
            assertTrue(awaitCatalogCount(snapshots, 1));
            assertEquals("world", snapshots.get(0).worlds().get(0).worldKey());
            assertEquals(0, provider.tileReads);
        } finally {
            sync.stop();
        }
    }

    @Test
    void explicitResyncRepublishesUnchangedCatalogForNewLinkSessions(@TempDir Path tiles) throws Exception {
        StubProvider provider = new StubProvider(tiles);
        List<WorldMapCatalog.Snapshot> snapshots = new CopyOnWriteArrayList<>();
        MapSync sync = new MapSync(
            Logger.getAnonymousLogger(), provider, new MapCatalog(), snapshots::add);

        sync.start();
        try {
            sync.resync();
            assertTrue(awaitCatalogCount(snapshots, 1));

            sync.resync();
            assertTrue(awaitCatalogCount(snapshots, 2));
        } finally {
            sync.stop();
        }
    }

    @Test
    void forwardsChangedTilesToActiveViewportsFromTheDedicatedWatcherThread(@TempDir Path tiles)
        throws Exception {
        StubProvider provider = new StubProvider(tiles);
        AtomicReference<MapTileChangeData> change = new AtomicReference<>();
        AtomicReference<Thread> callbackThread = new AtomicReference<>();
        CountDownLatch changed = new CountDownLatch(1);
        MapSync sync = new MapSync(Logger.getAnonymousLogger(), provider, new MapCatalog(),
            ignoredSnapshot -> { }, observed -> {
                change.set(observed);
                callbackThread.set(Thread.currentThread());
                changed.countDown();
            });

        sync.start();
        sync.resync();
        try {
            assertTrue(provider.observed.await(3, TimeUnit.SECONDS));
            assertTrue(provider.watching.await(3, TimeUnit.SECONDS));

            assertTrue(writeUntilChanged(tiles.resolve("0_0.png"), changed));
            assertEquals(new MapTileChangeData("world", 0, 0, 127, 127), change.get());
            assertEquals("theatron-map-sync", callbackThread.get().getName());
            assertTrue(provider.tileChanges.get() >= 1);
            assertEquals(0, provider.tileReads);
        } finally {
            sync.stop();
        }
    }

    @Test
    void forwardsDeletedTilesToActiveViewportsFromTheDedicatedWatcherThread(@TempDir Path tiles)
        throws Exception {
        Path tile = tiles.resolve("0_0.png");
        Files.writeString(tile, "tile");
        StubProvider provider = new StubProvider(tiles);
        AtomicReference<MapTileChangeData> change = new AtomicReference<>();
        AtomicReference<Thread> callbackThread = new AtomicReference<>();
        CountDownLatch changed = new CountDownLatch(1);
        MapSync sync = new MapSync(Logger.getAnonymousLogger(), provider, new MapCatalog(),
            ignoredSnapshot -> { }, observed -> {
                change.set(observed);
                callbackThread.set(Thread.currentThread());
                changed.countDown();
            });

        sync.start();
        sync.resync();
        try {
            assertTrue(provider.observed.await(3, TimeUnit.SECONDS));
            assertTrue(provider.watching.await(3, TimeUnit.SECONDS));
            assertTrue(awaitWatchedDirectoryCount(sync, 1));
            Files.delete(tile);

            assertTrue(changed.await(3, TimeUnit.SECONDS));
            assertEquals(new MapTileChangeData("world", 0, 0, 127, 127), change.get());
            assertEquals("theatron-map-sync", callbackThread.get().getName());
            assertEquals(1, provider.tileChanges.get());
            assertEquals(0, provider.tileReads);
        } finally {
            sync.stop();
        }
    }

    @Test
    void repeatedResyncKeepsOneDirectoryRegistrationAndOneDeletionCallback(@TempDir Path tiles)
        throws Exception {
        Path tile = tiles.resolve("0_0.png");
        Files.writeString(tile, "tile");
        StubProvider provider = new StubProvider(tiles);
        CountDownLatch changed = new CountDownLatch(1);
        MapSync sync = new MapSync(Logger.getAnonymousLogger(), provider, new MapCatalog(),
            ignoredSnapshot -> { }, ignored -> changed.countDown());

        sync.start();
        sync.resync();
        try {
            assertTrue(awaitTilesDirCalls(provider, 1));
            sync.resync();
            assertTrue(awaitTilesDirCalls(provider, 2));
            assertEquals(1, watchedDirectoryCount(sync));
            Files.delete(tile);

            assertTrue(changed.await(3, TimeUnit.SECONDS));
            Thread.sleep(100);
            assertEquals(1, provider.tileChanges.get());
        } finally {
            sync.stop();
        }
    }

    @Test
    void noticesTilesInATilesDirThatAppearsAfterItStarted(@TempDir Path root) throws Exception {
        Path tiles = root.resolve("world").resolve("flat");
        StubProvider provider = new StubProvider(tiles);
        List<WorldMapCatalog.Snapshot> snapshots = new CopyOnWriteArrayList<>();
        CountDownLatch changed = new CountDownLatch(1);
        MapSync sync = new MapSync(Logger.getAnonymousLogger(), provider, new MapCatalog(),
            snapshots::add, ignored -> changed.countDown());

        sync.start();
        sync.resync();
        try {
            assertTrue(awaitCatalogCount(snapshots, 1));
            assertFalse(snapshots.get(snapshots.size() - 1).worlds().get(0).covered());

            Files.createDirectories(tiles);
            Files.writeString(tiles.resolve("0_0.png"), "tile");

            assertTrue(awaitCovered(snapshots));
            assertTrue(awaitWatchedDirectoryCount(sync, 1));
            assertTrue(writeUntilChanged(tiles.resolve("0_0.png"), changed));
        } finally {
            sync.stop();
        }
    }

    private static boolean awaitCovered(List<WorldMapCatalog.Snapshot> snapshots) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (!snapshots.isEmpty() && snapshots.get(snapshots.size() - 1).worlds().get(0).covered()) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean awaitCatalogCount(List<WorldMapCatalog.Snapshot> snapshots, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            long actual = snapshots.size();
            if (actual >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static boolean writeUntilChanged(Path tile, CountDownLatch changed) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            Files.writeString(tile, "tile");
            if (changed.await(50, TimeUnit.MILLISECONDS)) return true;
        }
        return false;
    }

    private static boolean awaitTilesDirCalls(StubProvider provider, int expected) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (provider.tilesDirCalls.get() >= expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static int watchedDirectoryCount(MapSync sync) throws Exception {
        var field = MapSync.class.getDeclaredField("keysByDirectory");
        field.setAccessible(true);
        return ((Map<?, ?>) field.get(sync)).size();
    }

    private static boolean awaitWatchedDirectoryCount(MapSync sync, int expected) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            if (watchedDirectoryCount(sync) == expected) return true;
            Thread.sleep(10);
        }
        return false;
    }

    private static final class StubProvider implements MapProvider {
        private final Path tiles;
        private final CountDownLatch observed = new CountDownLatch(1);
        private final CountDownLatch watching = new CountDownLatch(1);
        private final AtomicReference<Thread> observationThread = new AtomicReference<>();
        private volatile int tileReads;
        private final AtomicInteger tileChanges = new AtomicInteger();
        private final AtomicInteger tilesDirCalls = new AtomicInteger();

        private StubProvider(Path tiles) { this.tiles = tiles; }
        @Override public boolean isAvailable() { return true; }
        @Override public String describe() { return "stub"; }
        @Override public List<String> mappedWorlds() {
            observationThread.compareAndSet(null, Thread.currentThread());
            observed.countDown();
            return List.of("world");
        }
        @Override public boolean hasMapView(String world) { return true; }
        @Override public RenderJobState renderJobState(String world) { return RenderJobState.IDLE; }
        @Override public RenderingPolicyState renderingPolicyState() {
            return RenderingPolicyState.ACTIVE;
        }
        @Override public MapManifestData manifest(String world) {
            return new MapManifestData(world, 128, 128, "png", List.of(0), 0, 0, 127, 127);
        }
        @Override public boolean hasRenderedTiles(String world) {
            if (!Files.isDirectory(tiles)) return false;
            try (var files = Files.list(tiles)) {
                return files.findAny().isPresent();
            } catch (IOException failure) {
                return false;
            }
        }
        @Override public Path tilesDir(String world) {
            watching.countDown();
            tilesDirCalls.incrementAndGet();
            return tiles;
        }
        @Override public MapTileData readTile(String world, Path file) {
            tileReads++;
            return null;
        }
        @Override public MapTileChangeData tileChange(String world, Path file) {
            tileChanges.incrementAndGet();
            return "0_0.png".equals(file.getFileName().toString())
                ? new MapTileChangeData(world, 0, 0, 127, 127) : null;
        }
        @Override public void triggerRender(
            String world, int minX, int minY, int minZ, int maxX, int maxY, int maxZ
        ) {}
    }
}
