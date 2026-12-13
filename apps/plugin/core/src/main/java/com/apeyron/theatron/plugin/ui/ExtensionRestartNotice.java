package com.apeyron.theatron.plugin.ui;

import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;

import java.util.function.BooleanSupplier;

/**
 * Tells an operator joining in game what the dashboard already says: Extension JARs load only when the server
 * starts, so the Engine's newer selection waits for a restart and publications that use it fail until then.
 */
public final class ExtensionRestartNotice implements Listener {

    private final BooleanSupplier restartPending;
    private final String permission;

    public ExtensionRestartNotice(BooleanSupplier restartPending, String permission) {
        this.restartPending = restartPending;
        this.permission = permission;
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        if (!event.getPlayer().hasPermission(permission) || !restartPending.getAsBoolean()) return;
        event.getPlayer().sendMessage(Branding.bannerLine());
        event.getPlayer().sendMessage(Branding.warn("The selected extensions load at the next server restart."));
        event.getPlayer().sendMessage(Branding.hint("Publications that use them fail until then."));
    }
}
