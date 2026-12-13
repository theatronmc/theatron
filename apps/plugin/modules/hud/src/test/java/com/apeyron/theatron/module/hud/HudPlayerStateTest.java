package com.apeyron.theatron.module.hud;

import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

final class HudPlayerStateTest {
    @Test
    void blockedDiskWriteDoesNotBlockRendererReadsOrPlayerToggles(@TempDir Path root) throws Exception {
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        HudPlayerState state = new HudPlayerState(new HudPreferenceFile(root.resolve("players.yml")) {
            @Override void write(java.util.Map<UUID, Boolean> values) throws java.io.IOException {
                entered.countDown();
                try { if (!release.await(5, java.util.concurrent.TimeUnit.SECONDS)) throw new AssertionError("write not released"); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new java.io.IOException(e); }
                super.write(values);
            }
        }, true);
        var worker = java.util.concurrent.Executors.newSingleThreadExecutor();
        var saving = worker.submit(() -> { state.save(); return null; });
        try {
            assertTrue(entered.await(5, java.util.concurrent.TimeUnit.SECONDS));
            UUID player = UUID.randomUUID();
            assertTimeoutPreemptively(java.time.Duration.ofSeconds(1), () -> {
                state.set(player, false);
                assertFalse(state.enabled(player));
            });
        } finally { release.countDown(); saving.get(); worker.shutdownNow(); }
    }

    @Test
    void saveBeforeAsyncLoadMergesExistingPreferencesInsteadOfErasingThem(@TempDir Path root)
        throws Exception {
        Path file = root.resolve("players.yml");
        UUID existing = UUID.randomUUID();
        UUID changedBeforeLoad = UUID.randomUUID();
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set(existing.toString(), false);
        yaml.set(changedBeforeLoad.toString(), true);
        yaml.save(file.toFile());

        HudPlayerState state = new HudPlayerState(file, true);
        state.set(changedBeforeLoad, false);
        state.save();

        HudPlayerState restarted = new HudPlayerState(file, true);
        restarted.load();
        assertFalse(restarted.enabled(existing));
        assertFalse(restarted.enabled(changedBeforeLoad));
        assertTrue(restarted.enabled(UUID.randomUUID()));
    }
}
