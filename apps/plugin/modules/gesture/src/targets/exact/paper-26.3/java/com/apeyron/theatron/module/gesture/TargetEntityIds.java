package com.apeyron.theatron.module.gesture;

import org.bukkit.Bukkit;
import org.bukkit.World;

/** Exact-lane seam: Paper 26.3, like 26.2, allocates entity ids per world and dropped the no-argument form (ADR-0134). */
final class TargetEntityIds {
    private TargetEntityIds() {}

    static int next(World world) {
        return Bukkit.getUnsafe().nextEntityId(world);
    }
}
