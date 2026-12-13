package com.apeyron.theatron.module.conversation;

import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;

/**
 * The interruptions of the session policy, moved in from the chat surface (ADR-0151): they end a
 * conversation the same way whichever renderer draws it. Distance and timeout are
 * {@link ConversationRuntime#enforcePolicy}, run every tick.
 */
final class ConversationSessionPolicy implements Listener {
    private final ConversationRuntime runtime;

    ConversationSessionPolicy(ConversationRuntime runtime) {
        this.runtime = runtime;
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = false)
    public void onDamage(EntityDamageEvent event) {
        if (event.getEntity() instanceof Player player) runtime.interrupt(player);
    }

    @EventHandler public void onDeath(PlayerDeathEvent event) { runtime.interrupt(event.getEntity()); }
    @EventHandler public void onTeleport(PlayerTeleportEvent event) { runtime.interrupt(event.getPlayer()); }
    @EventHandler public void onWorldChange(PlayerChangedWorldEvent event) { runtime.interrupt(event.getPlayer()); }

    /** After the renderers forgot the leaving player, so no presentation is restored to them. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onQuit(PlayerQuitEvent event) {
        runtime.clear(event.getPlayer());
    }
}
