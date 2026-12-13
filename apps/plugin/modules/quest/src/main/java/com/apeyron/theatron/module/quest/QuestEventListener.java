package com.apeyron.theatron.module.quest;

import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;

final class QuestEventListener implements Listener {
    private final QuestProjectionRuntime runtime;
    QuestEventListener(QuestProjectionRuntime runtime) { this.runtime = runtime; }

    @EventHandler
    public void onPlayerJoin(PlayerJoinEvent event) {
        runtime.playerAvailable(event.getPlayer().getUniqueId());
    }

    @EventHandler
    public void onPlayerQuit(PlayerQuitEvent event) {
        runtime.playerUnavailable(event.getPlayer().getUniqueId());
    }

    @EventHandler(ignoreCancelled = true)
    public void onEntityDeath(EntityDeathEvent event) {
        org.bukkit.entity.Player killer = event.getEntity().getKiller();
        if (killer == null) return;
        runtime.killed(killer.getUniqueId(), event.getEntityType().getKey().toString(),
            "entity-killed:" + event.getEntity().getUniqueId());
    }
}
