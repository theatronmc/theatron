package com.apeyron.theatron.plugin.extensions;

import com.apeyron.theatron.extensions.host.lifecycle.HostScheduler;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;

final class PaperExtensionScheduler implements HostScheduler, com.apeyron.theatron.api.MainThread {
    private final JavaPlugin plugin;
    PaperExtensionScheduler(JavaPlugin plugin) { this.plugin = plugin; }
    @Override public boolean isServerThread() { return Bukkit.isPrimaryThread(); }
    @Override public void assertServerThread() {
        if (!isServerThread()) throw new IllegalStateException("Extension host requires the server thread");
    }
    @Override public void execute(Runnable task) {
        if (isServerThread()) task.run();
        else Bukkit.getScheduler().runTask(plugin, task);
    }
    @Override public com.apeyron.theatron.api.Registration later(long ticks, Runnable task) {
        assertServerThread();
        if (ticks < 1) throw new IllegalArgumentException("Positive tick delay required");
        var scheduled = Bukkit.getScheduler().runTaskLater(plugin, task, ticks);
        return scheduled::cancel;
    }
    @Override public com.apeyron.theatron.api.Registration repeating(long delay, long period, Runnable task) {
        assertServerThread();
        if (delay < 0 || period < 1) throw new IllegalArgumentException("Invalid repeating schedule");
        var scheduled = Bukkit.getScheduler().runTaskTimer(plugin, task, delay, period);
        return scheduled::cancel;
    }
}
