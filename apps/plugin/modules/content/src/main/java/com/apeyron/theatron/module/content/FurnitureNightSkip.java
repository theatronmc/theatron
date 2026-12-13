package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.World;
import org.bukkit.entity.Player;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.IntSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Theatron's own night skip for players lying on {@code skipNight} furniture beds, which vanilla never counts as sleeping. Server
 * thread, per world, event-driven: nothing polls. A check is scheduled once for when a sleeper will have lain long enough, and
 * after a sleeper wakes or quits and a player enters or leaves a vanilla bed; a check that does not skip schedules the next moment
 * one of the sleepers it counted becomes a deep sleeper, or dusk when they lie by day, and nothing when neither will come. The rule
 * is {@link #skips}.
 */
final class FurnitureNightSkip implements AutoCloseable {
    /** How long a sleeper lies before they count, as vanilla's deep sleep. */
    static final int DEEP_SLEEP_TICKS = 100;
    private static final long DAY = 24000;
    /** The time of day from which vanilla lets players sleep. */
    static final int DUSK = 12542;

    /** A world's night as the rule reads it. {@code deepSleepers}: furniture sleepers lying long enough plus vanilla sleepers
     * asleep long enough; {@code active}: players in the world who are not spectators. */
    record Night(World.Environment environment, boolean dark, boolean thundering, boolean daylightCycle, int sleepingPercentage,
                 int active, int deepSleepers) {}

    /** The furniture sleepers the skip counts and wakes. */
    interface Sleepers {
        /** The ticks at which each player lying on a {@code skipNight} bed in this world lay down. */
        List<Integer> since(World world);

        /** Sleepers who have lain {@link #DEEP_SLEEP_TICKS} by {@code now} are counted by vanilla from now on (sleeping ignored). */
        void deep(World world, int now);

        /** The night was skipped: every furniture sleeper in the world wakes. */
        void morning(World world);
    }

    private final MainThread main;
    private final IntSupplier ticks;
    private final Sleepers sleepers;
    private final Logger logger;
    private final Map<UUID, Scheduled> checks = new HashMap<>();
    private boolean closed;

    private record Scheduled(int due, Registration registration) {}

    FurnitureNightSkip(MainThread main, IntSupplier ticks, Sleepers sleepers, Logger logger) {
        this.main = Objects.requireNonNull(main, "main");
        this.ticks = Objects.requireNonNull(ticks, "ticks");
        this.sleepers = Objects.requireNonNull(sleepers, "sleepers");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    /**
     * The rule: an overworld-like world ({@code NORMAL}) that is dark or thundering, with the daylight cycle on, where deep sleepers
     * reach {@code max(1, ceil(active × playersSleepingPercentage / 100))}.
     */
    static boolean skips(Night night) {
        if (night.environment() != World.Environment.NORMAL || !(night.dark() || night.thundering()) || !night.daylightCycle())
            return false;
        long needed = Math.max(1, (long) Math.ceil(night.active() * (double) night.sleepingPercentage() / 100.0));
        return night.deepSleepers() >= needed;
    }

    /** One check of {@code world} in {@code delay} ticks; an earlier one already scheduled stands (it schedules the next itself). */
    void schedule(World world, int delay) {
        if (closed) return;
        int due = ticks.getAsInt() + Math.max(1, delay);
        Scheduled pending = checks.get(world.getUID());
        if (pending != null && pending.due() <= due) return;
        if (pending != null) pending.registration().close();
        UUID worldId = world.getUID();
        checks.put(worldId, new Scheduled(due, main.later(Math.max(1, delay), () -> {
            checks.remove(worldId);
            World now = Bukkit.getWorld(worldId);
            if (now != null && !closed) check(now);
        })));
    }

    /** Skips the night when the rule holds; otherwise schedules the moment a counted sleeper becomes a deep one, if any will. */
    void check(World world) {
        List<Integer> lying = sleepers.since(world);
        if (lying.isEmpty() || closed) return;
        int now = ticks.getAsInt();
        sleepers.deep(world, now);
        int deep = 0;
        int next = Integer.MAX_VALUE;
        for (int since : lying) {
            int asleep = now - since;
            if (asleep >= DEEP_SLEEP_TICKS) deep++;
            else next = Math.min(next, DEEP_SLEEP_TICKS - asleep);
        }
        int active = 0;
        for (Player player : world.getPlayers()) {
            if (player.getGameMode() == GameMode.SPECTATOR) continue;
            active++;
            if (!player.isSleeping()) continue;
            if (player.getSleepTicks() >= DEEP_SLEEP_TICKS) deep++;
            else next = Math.min(next, DEEP_SLEEP_TICKS - player.getSleepTicks());
        }
        Night night = new Night(world.getEnvironment(), !world.isDayTime(), world.isThundering(), ContentWorldRules.daylightCycle(world),
            ContentWorldRules.sleepingPercentage(world), active, deep);
        if (skips(night)) {
            morning(world);
            return;
        }
        // Lying down by day counts once night falls: one check at dusk, while the clock runs.
        if (night.environment() == World.Environment.NORMAL && night.daylightCycle() && !night.dark() && !night.thundering())
            next = Math.min(next, untilDusk(world.getFullTime()));
        if (next != Integer.MAX_VALUE) schedule(world, next);
    }

    /** Ticks until the next dusk; shortly after it, while the sky is still darkening, a moment. */
    static int untilDusk(long time) {
        long tod = Math.floorMod(time, DAY);
        if (tod < DUSK) return (int) (DUSK - tod);
        if (tod < DUSK + 1000) return 20;
        return (int) (DAY - tod + DUSK);
    }

    private void morning(World world) {
        long time = world.getFullTime();
        try {
            world.setFullTime(time + DAY - Math.floorMod(time, DAY));
        } catch (RuntimeException clockless) {
            // A world without a clock (26.x throws) has no night to skip: its sleepers keep lying.
            logger.log(Level.FINE, "A world whose time cannot be set was not skipped to morning", clockless);
            return;
        }
        if (ContentWorldRules.weatherCycle(world)) {
            world.setStorm(false);
            world.setThundering(false);
        }
        sleepers.morning(world);
    }

    @Override public void close() {
        closed = true;
        checks.values().forEach(scheduled -> scheduled.registration().close());
        checks.clear();
    }
}
