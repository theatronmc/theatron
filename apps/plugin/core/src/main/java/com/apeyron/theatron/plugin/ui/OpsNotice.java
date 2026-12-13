package com.apeyron.theatron.plugin.ui;

import net.kyori.adventure.text.Component;

import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.plugin.Plugin;

import java.util.List;

/**
 * Sends a message to every ONLINE operator ({@code theatron.admin}) — the missing feedback channel
 * for work that finishes AFTER a command returns (sprint 20). The self-updater and the provisioner
 * run off the main thread and log to the console; but the person who just ran {@code /theatron link}
 * is standing in-game and never sees the console, so "dependencies downloaded, restart to apply"
 * would otherwise reach nobody. This hops to the main thread (a Player may only be messaged there,
 * ADR-0012) and messages the admins who are online right now.
 */
public final class OpsNotice {

    private OpsNotice() {}

    /** Message every online {@code theatron.admin}. Safe to call from any thread — it hops to main. */
    public static void toOnlineAdmins(Plugin plugin, Component message) {
        toOnlineAdmins(plugin, List.of(message));
    }

    /** Send one formatted block under a single heading, preserving list semantics. */
    public static void toOnlineAdmins(Plugin plugin, List<Component> messages) {
        // `runTask` throws once the plugin is disabled (a notice racing onDisable); a lost message
        // during shutdown is harmless, so skip rather than throw.
        if (!plugin.isEnabled()) return;
        List<Component> snapshot = List.copyOf(messages);
        plugin.getServer().getScheduler().runTask(plugin, () -> {
            for (Player p : Bukkit.getOnlinePlayers()) {
                if (p.hasPermission("theatron.admin")) {
                    p.sendMessage(Branding.bannerLine());
                    snapshot.forEach(p::sendMessage);
                }
            }
        });
    }
}
