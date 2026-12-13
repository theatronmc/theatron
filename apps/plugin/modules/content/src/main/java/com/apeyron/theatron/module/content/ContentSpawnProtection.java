package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Player;

/** Shared spawn-protection policy; target adapter resolves Paper's authoritative spawn world. */
final class ContentSpawnProtection {
    private ContentSpawnProtection() {}

    static boolean canBuild(Player player, Block target) {
        int radius = Bukkit.getSpawnRadius();
        if (radius <= 0 || Bukkit.getOperators().isEmpty() || player.isOp()) return true;
        World spawnWorld = ContentSpawnWorld.resolve();
        World world = target.getWorld();
        if (spawnWorld == null || !spawnWorld.getUID().equals(world.getUID())) return true;
        Location spawn = spawnWorld.getSpawnLocation();
        int distance = Math.max(Math.abs(target.getX() - spawn.getBlockX()), Math.abs(target.getZ() - spawn.getBlockZ()));
        return distance > radius;
    }
}
