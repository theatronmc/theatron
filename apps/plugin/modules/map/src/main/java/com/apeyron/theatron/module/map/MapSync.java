package com.apeyron.theatron.module.map;

import static java.nio.file.StandardWatchEventKinds.ENTRY_CREATE;
import static java.nio.file.StandardWatchEventKinds.ENTRY_DELETE;
import static java.nio.file.StandardWatchEventKinds.ENTRY_MODIFY;
import static java.nio.file.StandardWatchEventKinds.OVERFLOW;

import com.apeyron.theatron.api.world.WorldMapCatalog;
import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.WatchEvent;
import java.nio.file.WatchKey;
import java.nio.file.WatchService;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Publishes cached map observations only; terrain is requested through live viewport leases. */
public final class MapSync {
    private static final long POLL_MS = 1000;
    private final Logger log;
    private final MapProvider provider;
    private final MapCatalog catalog;
    private final Consumer<WorldMapCatalog.Snapshot> outbound;
    private final Consumer<MapTileChangeData> viewportChanges;
    private volatile boolean running;
    private volatile boolean resyncRequested;
    private volatile WorldMapCatalog.Snapshot lastCatalog;
    private Thread thread;
    private WatchService watch;
    private final Map<WatchKey, WatchContext> keys = new HashMap<>();
    private final Map<Path, WatchKey> keysByDirectory = new HashMap<>();

    private record WatchContext(String world, Path dir) {}

    public MapSync(Logger log, MapProvider provider, MapCatalog catalog,
                   Consumer<WorldMapCatalog.Snapshot> outbound) {
        this(log, provider, catalog, outbound, ignored -> { });
    }

    public MapSync(Logger log, MapProvider provider, MapCatalog catalog,
                   Consumer<WorldMapCatalog.Snapshot> outbound,
                   Consumer<MapTileChangeData> viewportChanges) {
        this.log = log;
        this.provider = provider;
        this.catalog = catalog;
        this.outbound = outbound;
        this.viewportChanges = viewportChanges;
    }

    public void start() {
        running = true;
        thread = new Thread(this::run, "theatron-map-sync");
        thread.setDaemon(true);
        thread.start();
    }

    public void stop() {
        running = false;
        if (thread != null) thread.interrupt();
    }

    /** Re-observe provider catalog state; never enumerate or send terrain. */
    public void resync() {
        lastCatalog = null;
        resyncRequested = true;
    }

    private void run() {
        try {
            watch = FileSystems.getDefault().newWatchService();
        } catch (IOException failure) {
            log.log(Level.WARNING, "[Theatron] could not start the map watch service", failure);
            return;
        }
        long nextCoverageCheck = System.nanoTime();
        while (running) {
            try {
                if (resyncRequested) {
                    resyncRequested = false;
                    catalog.observeProvider(provider);
                    registerWatchedWorlds();
                } else if (System.nanoTime() - nextCoverageCheck >= 0) {
                    // A world's tiles dir can appear after its watch was set up (its first full render):
                    // until it holds tiles, look again, and watch it once it does.
                    nextCoverageCheck = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(POLL_MS);
                    if (catalog.observeUncovered(provider)) registerWatchedWorlds();
                }
                pushCatalogIfChanged();
                WatchKey key = watch.poll(POLL_MS, TimeUnit.MILLISECONDS);
                if (key == null) continue;
                WatchContext context = keys.get(key);
                if (context != null) handleEvents(key, context);
                if (!key.reset()) removeKey(key);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            } catch (Throwable failure) {
                log.log(Level.WARNING, "[Theatron] map catalog sync error", failure);
            }
        }
        closeWatch();
    }

    private void pushCatalogIfChanged() {
        WorldMapCatalog.Snapshot next = catalog.snapshot(provider);
        if (next.equals(lastCatalog)) return;
        lastCatalog = next;
        outbound.accept(next);
    }

    private void handleEvents(WatchKey key, WatchContext context) {
        for (WatchEvent<?> event : key.pollEvents()) {
            if (event.kind() == OVERFLOW) {
                resyncRequested = true;
                continue;
            }
            Path changed = context.dir().resolve((Path) event.context());
            if (event.kind() == ENTRY_CREATE && Files.isDirectory(changed)) {
                registerTree(context.world(), changed);
                continue;
            }
            if (event.kind() == ENTRY_DELETE) removeDirectoriesAtOrBelow(changed);
            MapTileChangeData change = provider.tileChange(context.world(), changed);
            if (change == null) continue;
            catalog.observedTile(context.world());
            viewportChanges.accept(change);
            pushCatalogIfChanged();
        }
    }

    private void registerWatchedWorlds() {
        Map<Path, String> desired = new HashMap<>();
        for (String world : provider.mappedWorlds()) {
            Path directory = provider.tilesDir(world);
            if (directory != null && Files.isDirectory(directory)) {
                collectDirectories(world, directory, desired);
            }
        }
        removeStaleDirectories(desired);
        desired.forEach((directory, world) -> registerDirectory(world, directory));
    }

    private void registerTree(String world, Path root) {
        Map<Path, String> directories = new HashMap<>();
        collectDirectories(world, root, directories);
        directories.forEach((directory, owner) -> registerDirectory(owner, directory));
    }

    private void collectDirectories(String world, Path root, Map<Path, String> destination) {
        Path directory = normalized(root);
        destination.put(directory, world);
        try (DirectoryStream<Path> children = Files.newDirectoryStream(root, Files::isDirectory)) {
            for (Path child : children) collectDirectories(world, child, destination);
        } catch (IOException failure) {
            log.log(Level.FINE, "[Theatron] could not register map watch tree", failure);
        }
    }

    private void registerDirectory(String world, Path directory) {
        WatchKey existing = keysByDirectory.get(directory);
        if (existing != null) {
            WatchContext context = keys.get(existing);
            if (existing.isValid() && context != null && context.world().equals(world)) return;
            removeKey(existing);
        }
        try {
            WatchKey key = directory.register(watch, ENTRY_CREATE, ENTRY_MODIFY, ENTRY_DELETE);
            keys.put(key, new WatchContext(world, directory));
            keysByDirectory.put(directory, key);
        } catch (IOException failure) {
            log.log(Level.FINE, "[Theatron] could not watch " + directory, failure);
        }
    }

    private void removeStaleDirectories(Map<Path, String> desired) {
        for (Path directory : new ArrayList<>(keysByDirectory.keySet())) {
            WatchKey key = keysByDirectory.get(directory);
            WatchContext context = key == null ? null : keys.get(key);
            if (!desired.containsKey(directory) || context == null
                || !desired.get(directory).equals(context.world())) {
                removeKey(key);
            }
        }
    }

    private void removeDirectoriesAtOrBelow(Path root) {
        Path normalizedRoot = normalized(root);
        for (Path directory : new ArrayList<>(keysByDirectory.keySet())) {
            if (directory.startsWith(normalizedRoot)) removeKey(keysByDirectory.get(directory));
        }
    }

    private void removeKey(WatchKey key) {
        if (key == null) return;
        WatchContext context = keys.remove(key);
        if (context != null) keysByDirectory.remove(context.dir(), key);
        key.cancel();
    }

    private static Path normalized(Path path) {
        return path.toAbsolutePath().normalize();
    }

    private void closeWatch() {
        for (WatchKey key : new ArrayList<>(keys.keySet())) removeKey(key);
        if (watch != null) {
            try {
                watch.close();
            } catch (IOException ignored) {
                // Closing during shutdown.
            }
            watch = null;
        }
        keys.clear();
        keysByDirectory.clear();
    }
}
