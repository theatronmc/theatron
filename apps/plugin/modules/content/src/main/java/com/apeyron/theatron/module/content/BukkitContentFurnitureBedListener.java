package com.apeyron.theatron.module.content;

import io.papermc.paper.event.player.PlayerTrackEntityEvent;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerBedEnterEvent;
import org.bukkit.event.player.PlayerBedLeaveEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.bukkit.event.world.TimeSkipEvent;

import java.util.Objects;

/**
 * Paper's side of furniture beds. Nothing is decided here: every way a sleeper is woken (damage, death, a teleport that stood) is
 * read at {@code MONITOR}; a logout and a world change, which cannot be cancelled, at {@code HIGHEST}, the logout before the server
 * saves the player. Tracking starts re-show sleepers to new viewers; vanilla bed entries and exits, logouts, world and game mode
 * changes re-check the night, and vanilla's own night skip wakes furniture sleepers.
 */
final class BukkitContentFurnitureBedListener implements Listener {
    private final ContentFurnitureBeds beds;

    BukkitContentFurnitureBedListener(ContentFurnitureBeds beds) {
        this.beds = Objects.requireNonNull(beds, "beds");
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDamage(EntityDamageEvent event) {
        if (!event.isCancelled() && event.getEntity() instanceof Player player) beds.damaged(player, event.getFinalDamage());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDeath(PlayerDeathEvent event) {
        if (!event.isCancelled()) beds.died(event.getEntity());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onTeleport(PlayerTeleportEvent event) {
        if (!event.isCancelled()) beds.teleported(event.getPlayer());
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onWorldChange(PlayerChangedWorldEvent event) { beds.changedWorld(event.getPlayer(), event.getFrom()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onQuit(PlayerQuitEvent event) { beds.quit(event.getPlayer()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onGameMode(PlayerGameModeChangeEvent event) {
        if (!event.isCancelled()) beds.gameModeChanged(event.getPlayer(), event.getNewGameMode());
    }

    /** Vanilla skipped the night (its own sleepers): furniture sleepers wake with it. Content's own skip is a CUSTOM skip. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onTimeSkip(TimeSkipEvent event) {
        if (!event.isCancelled() && event.getSkipReason() == TimeSkipEvent.SkipReason.NIGHT_SKIP) beds.nightSkipped(event.getWorld());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onTrack(PlayerTrackEntityEvent event) {
        if (!event.isCancelled()) beds.tracked(event.getPlayer(), event.getEntity());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBedEnter(PlayerBedEnterEvent event) {
        if (!event.isCancelled()) beds.vanillaBed(event.getPlayer().getWorld());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBedLeave(PlayerBedLeaveEvent event) { beds.vanillaBed(event.getPlayer().getWorld()); }
}
