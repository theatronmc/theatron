package com.apeyron.theatron.plugin.link;

import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;

/**
 * What the link reports about this server, sampled on the main thread and published to
 * the network thread.
 *
 * <p><b>This class exists because of ADR-0012.</b> The link client runs entirely off the
 * main thread — it must, since it does I/O — but the server-state values it reports,
 * {@code Bukkit.getOnlinePlayers()} and {@code Bukkit.getTPS()}, read server state that
 * belongs to the main thread. Calling them from the network thread is the kind of race
 * that works for months and then corrupts something during a busy tick.
 *
 * <p>So the values are sampled by a main-thread task and published through {@code volatile}
 * fields, which the network thread reads without any lock at all.
 *
 * <p><b>Cost.</b> One task every {@value #SAMPLE_INTERVAL_TICKS} ticks, doing two field
 * reads — {@code getOnlinePlayers().size()} walks an already-built collection and
 * {@code getTPS()} returns an array the tick loop maintains anyway. Neither allocates and
 * neither iterates the world. This is polling, which ADR-0012 warns about, but the thing
 * it warns about is polling <i>every tick</i>; five seconds is 100 ticks, and the
 * alternative — event listeners for join and quit — buys nothing for TPS, which has no
 * event, and would leave two mechanisms where one does.
 */
public final class ServerSnapshot implements ServerMetrics {

    /** 100 ticks ≈ 5 seconds. Far finer than the 30-second heartbeat needs. */
    private static final long SAMPLE_INTERVAL_TICKS = 100L;

    private final JavaPlugin plugin;
    private BukkitTask task;

    /**
     * Written by the main thread, read by the network thread. {@code volatile} is exactly
     * the right amount of synchronisation here: the reader needs a recent value, not a
     * consistent pair, and a lock shared with the main thread is a lock the main thread
     * can wait on.
     */
    private volatile int onlinePlayers = 0;
    private volatile double tps = 0.0;
    private volatile long heapUsedMb = 0;
    private volatile long heapMaxMb = 0;

    public ServerSnapshot(JavaPlugin plugin) {
        this.plugin = plugin;
    }

    public void start() {
        sample(); // so the very first `link.hello` carries a real number, not a zero
        task = Bukkit.getScheduler().runTaskTimer(
            plugin, this::sample, SAMPLE_INTERVAL_TICKS, SAMPLE_INTERVAL_TICKS);
    }

    public void stop() {
        if (task != null) {
            task.cancel();
            task = null;
        }
    }

    private void sample() {
        onlinePlayers = Bukkit.getOnlinePlayers().size();
        double[] recent = Bukkit.getTPS();
        // Zero means "no reading yet" to `Frames.heartbeat`, which then omits the field
        // rather than reporting a number the server has not actually produced.
        tps = recent.length > 0 ? recent[0] : 0.0;
        Runtime runtime = Runtime.getRuntime();
        heapUsedMb = bytesToMb(runtime.totalMemory() - runtime.freeMemory());
        heapMaxMb = bytesToMb(runtime.maxMemory());
    }

    @Override
    public int onlinePlayers() {
        return onlinePlayers;
    }

    @Override
    public double tps() {
        return tps;
    }

    @Override
    public long heapUsedMb() {
        return heapUsedMb;
    }

    @Override
    public long heapMaxMb() {
        return heapMaxMb;
    }

    private static long bytesToMb(long bytes) {
        return Math.max(0, bytes / (1024L * 1024L));
    }
}
