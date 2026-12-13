package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.sk89q.worldedit.bukkit.BukkitAdapter;
import com.sk89q.worldedit.math.BlockVector2;
import com.sk89q.worldedit.math.BlockVector3;
import com.sk89q.worldguard.internal.platform.WorldGuardPlatform;
import com.sk89q.worldguard.WorldGuard;
import com.sk89q.worldguard.protection.flags.Flag;
import com.sk89q.worldguard.protection.flags.Flags;
import org.bukkit.World;
import org.bukkit.Bukkit;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Bounded, read-only compatibility checks for the public APIs consumed by Regions. */
final class RegionsProviderProbe {
    private RegionsProviderProbe() {}

    static ProviderProbeResult worldEdit() {
        return worldEdit(Bukkit.getWorlds());
    }

    static ProviderProbeResult worldGuard() {
        try {
            return worldGuard(WorldGuard.getInstance().getPlatform(), Bukkit.getWorlds());
        } catch (RuntimeException | LinkageError failure) {
            return failed(failure);
        }
    }

    static ProviderProbeResult worldEdit(List<World> loadedWorlds) {
        try {
            World world = loadedWorld(loadedWorlds);
            var adapted = require(BukkitAdapter.adapt(world), "WorldEdit Bukkit world adapter");
            String name = require(adapted.getName(), "adapted WorldEdit world name");
            if (!world.getName().equals(name)) {
                throw new IllegalStateException("WorldEdit adapted a different loaded world");
            }

            var spawn = world.getSpawnLocation();
            BlockVector2 horizontal = BlockVector2.at(spawn.getBlockX(), spawn.getBlockZ());
            BlockVector3 position = BlockVector3.at(
                spawn.getBlockX(), spawn.getBlockY(), spawn.getBlockZ());
            if (horizontal.x() != position.x() || horizontal.z() != position.z()) {
                throw new IllegalStateException("WorldEdit public vector coordinates are inconsistent");
            }
            return ProviderProbeResult.passed();
        } catch (RuntimeException | LinkageError failure) {
            return failed(failure);
        }
    }

    static ProviderProbeResult worldGuard(WorldGuardPlatform platform, List<World> loadedWorlds) {
        try {
            World world = loadedWorld(loadedWorlds);
            WorldGuardPlatform activePlatform = require(platform, "WorldGuard platform");
            require(activePlatform.getSessionManager(), "WorldGuard session manager");
            var container = require(activePlatform.getRegionContainer(), "WorldGuard Region container");
            var adapted = require(BukkitAdapter.adapt(world), "WorldEdit Bukkit world adapter");
            var manager = require(container.get(adapted), "WorldGuard Region manager for " + world.getName());
            Map<String, ?> regions = require(manager.getRegions(), "WorldGuard Region view");
            regions.size();

            for (Flag<?> flag : requiredFlags()) {
                Flag<?> available = require(flag, "WorldGuard required flag");
                if (available.getName() == null || available.getName().isBlank()) {
                    throw new IllegalStateException("WorldGuard required flag has no identity");
                }
            }
            return ProviderProbeResult.passed();
        } catch (RuntimeException | LinkageError failure) {
            return failed(failure);
        }
    }

    private static World loadedWorld(List<World> loadedWorlds) {
        if (loadedWorlds == null || loadedWorlds.isEmpty() || loadedWorlds.getFirst() == null) {
            throw new IllegalStateException("No loaded Bukkit world is available for the provider probe");
        }
        return loadedWorlds.getFirst();
    }

    private static List<Flag<?>> requiredFlags() {
        List<Flag<?>> flags = new ArrayList<>(WorldGuardRegionProvider.stateFlags().values());
        flags.addAll(List.of(
            Flags.PASSTHROUGH,
            Flags.GAME_MODE,
            Flags.WEATHER_LOCK,
            Flags.DENY_SPAWN,
            Flags.DENY_MESSAGE,
            Flags.ENTRY_DENY_MESSAGE,
            Flags.EXIT_DENY_MESSAGE,
            Flags.GREET_TITLE,
            Flags.FAREWELL_TITLE,
            Flags.HEAL_DELAY,
            Flags.HEAL_AMOUNT,
            Flags.MIN_HEAL,
            Flags.MAX_HEAL,
            Flags.FEED_DELAY,
            Flags.FEED_AMOUNT,
            Flags.MIN_FOOD,
            Flags.MAX_FOOD));
        return List.copyOf(flags);
    }

    private static <T> T require(T value, String surface) {
        if (value == null) throw new IllegalStateException(surface + " is unavailable");
        return value;
    }

    private static ProviderProbeResult failed(Throwable failure) {
        String message = failure.getMessage();
        return ProviderProbeResult.failed(failure.getClass().getSimpleName()
            + (message == null || message.isBlank() ? "" : ": " + message));
    }
}
