package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.World;

/** paper-1.21 family: protects the first loaded world; the API has no respawn-world selector before 1.21.11. */
final class ContentSpawnWorld {
    private ContentSpawnWorld() {}

    static World resolve() {
        return Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
    }
}
