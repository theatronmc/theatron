package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.World;

/** paper-26 family: protects the configured respawn world, falling back to the first loaded world when unnamed. */
final class ContentSpawnWorld {
    private ContentSpawnWorld() {}

    static World resolve() {
        try {
            World respawn = Bukkit.getServer().getRespawnWorld();
            if (respawn != null) return respawn;
        } catch (RuntimeException unnamed) {
            // Server exposes no named respawn world yet; first world remains authoritative fallback.
        }
        return Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
    }
}
