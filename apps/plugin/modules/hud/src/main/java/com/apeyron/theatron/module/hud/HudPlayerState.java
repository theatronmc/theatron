package com.apeyron.theatron.module.hud;

import java.io.IOException;
import java.nio.file.Path;
import java.util.*;

final class HudPlayerState {
    private final HudPreferenceFile storage;
    private final Object ioLock = new Object();
    private final boolean enabledByDefault;
    private final Map<UUID, Boolean> overrides = new HashMap<>();
    private boolean loaded;

    HudPlayerState(Path file, boolean enabledByDefault) {
        this(new HudPreferenceFile(file), enabledByDefault);
    }

    HudPlayerState(HudPreferenceFile storage, boolean enabledByDefault) {
        this.storage = storage;
        this.enabledByDefault = enabledByDefault;
    }

    void load() throws IOException {
        synchronized (ioLock) {
            if (loaded) return;
            Map<UUID, Boolean> persisted = storage.read();
            synchronized (this) { persisted.forEach(overrides::putIfAbsent); }
            loaded = true;
        }
    }

    synchronized boolean enabled(UUID playerId) { return overrides.getOrDefault(playerId, enabledByDefault); }
    synchronized void set(UUID playerId, boolean enabled) { overrides.put(playerId, enabled); }

    void save() throws IOException {
        synchronized (ioLock) {
            load();
            Map<UUID, Boolean> snapshot;
            synchronized (this) { snapshot = Map.copyOf(overrides); }
            storage.write(snapshot);
        }
    }
}
