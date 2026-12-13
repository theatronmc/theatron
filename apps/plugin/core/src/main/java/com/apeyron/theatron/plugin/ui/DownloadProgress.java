package com.apeyron.theatron.plugin.ui;

import net.kyori.adventure.bossbar.BossBar;
import net.kyori.adventure.text.Component;

import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.Plugin;

/**
 * A download progress bar for the operators (sprint 20) — an Adventure {@link BossBar} shown to the
 * online {@code theatron.admin} players while a dependency downloads, so whoever ran
 * {@code /theatron link} actually sees the fetch happen (S3 sends a Content-Length, so it is a real
 * percentage, not a spinner).
 *
 * <p>The bar is created off the main thread but every player-facing / bar-mutating call hops to the
 * main thread (Bukkit audiences must be touched there, ADR-0012); {@link #update} is throttled to
 * whole-percent changes so at most ~100 tiny tasks run over a multi-second download.
 */
public final class DownloadProgress implements Listener {

    private final Plugin plugin;
    private final BossBar bar;
    private volatile String label = "Theatron · Installazione";
    private volatile boolean active;
    private volatile int lastPercent = -1;
    private volatile long generation;

    public DownloadProgress(Plugin plugin) {
        this.plugin = plugin;
        this.bar = BossBar.bossBar(
            Component.text(label + " …"), 0f, BossBar.Color.GREEN, BossBar.Overlay.PROGRESS);
        plugin.getServer().getPluginManager().registerEvents(this, plugin);
    }

    /** Start one artifact inside a longer installation batch, preserving a single boss bar. */
    public void begin(int index, int total, String artifact) {
        this.label = "Theatron · Installazione " + index + "/" + total + " · " + artifact;
        this.lastPercent = -1;
        this.active = true;
        long currentGeneration = ++generation;
        onMain(() -> {
            if (!active || generation != currentGeneration) return;
            bar.progress(0f);
            bar.name(Component.text(label + "  0%"));
            showToAdmins();
        });
    }

    /** Show the bar to every online {@code theatron.admin}. */
    public void show() {
        active = true;
        onMain(this::showToAdmins);
    }

    /** Advance the bar; call freely from the download thread. {@code total <= 0} means unknown → no-op. */
    public void update(long read, long total) {
        if (total <= 0) return;
        int pct = (int) Math.min(100, read * 100 / total);
        if (pct == lastPercent) return;
        lastPercent = pct;
        float progress = Math.max(0f, Math.min(1f, (float) read / (float) total));
        long currentGeneration = generation;
        String currentLabel = label;
        onMain(() -> {
            if (!active || generation != currentGeneration) return;
            bar.progress(progress);
            bar.name(Component.text(currentLabel + "  " + pct + "%"));
        });
    }

    /** Remove the bar from everyone. Safe to call once, from any thread. */
    public void close() {
        active = false;
        generation++;
        onMain(() -> {
            for (Player p : Bukkit.getOnlinePlayers()) p.hideBossBar(bar);
        });
    }

    /** Called from the plugin's main-thread disable callback; does not depend on enabled state. */
    public void shutdown() {
        active = false;
        generation++;
        if (Bukkit.isPrimaryThread()) {
            for (Player p : Bukkit.getOnlinePlayers()) p.hideBossBar(bar);
        } else {
            close();
        }
    }

    @EventHandler
    public void onPlayerJoin(PlayerJoinEvent event) {
        if (active && event.getPlayer().hasPermission("theatron.admin")) {
            event.getPlayer().showBossBar(bar);
        }
    }

    private void showToAdmins() {
        for (Player p : Bukkit.getOnlinePlayers()) {
            if (p.hasPermission("theatron.admin")) p.showBossBar(bar);
        }
    }

    /**
     * Run on the main thread — but ONLY while the plugin is enabled. `getScheduler().runTask` throws
     * `IllegalStateException` once the plugin is disabled, which is reachable when a download is
     * aborted during onDisable (the finally-block {@link #close()}). During shutdown a boss bar that
     * never updates or clears is harmless, so this is a safe no-op there.
     */
    private void onMain(Runnable task) {
        if (!plugin.isEnabled()) return;
        plugin.getServer().getScheduler().runTask(plugin, task);
    }
}
