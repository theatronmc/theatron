package com.apeyron.theatron.module.gesture;

import org.bukkit.Bukkit;
import org.bukkit.World;

/** Exact-lane seam: every lane up to 26.1.2 hands out entity ids without a world (ADR-0134). */
final class TargetEntityIds {
    private TargetEntityIds() {}

    static int next(World world) {
        return Bukkit.getUnsafe().nextEntityId();
    }
}
