package com.apeyron.theatron.module.content;

import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDismountEvent;
import org.bukkit.event.entity.EntityMountEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;

import java.util.Objects;

/**
 * Paper's side of furniture seats. The one decision, at {@code HIGHEST}, is a deny: nothing mounts a furniture entity but the seat
 * mount Content makes. Cancellable ways of leaving a seat (a dismount, a death, a teleport) are read at {@code MONITOR}, once they
 * stood: the seat is released in memory, and its entity taken back from the player on a later tick, never inside the event. Events
 * that cannot be cancelled (logout, world change, join) are handled at {@code HIGHEST}; a logout's before the server saves the player.
 */
final class BukkitContentFurnitureSeatListener implements Listener {
    private final ContentFurnitureSeats seats;

    BukkitContentFurnitureSeatListener(ContentFurnitureSeats seats) {
        this.seats = Objects.requireNonNull(seats, "seats");
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onMount(EntityMountEvent event) {
        if (seats.refusesMount(event.getEntity(), event.getMount())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDismount(EntityDismountEvent event) {
        if (!event.isCancelled()) seats.dismounted(event.getEntity(), event.getDismounted());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDeath(PlayerDeathEvent event) {
        if (!event.isCancelled()) seats.died(event.getEntity());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onTeleport(PlayerTeleportEvent event) {
        if (!event.isCancelled()) seats.teleported(event.getPlayer());
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onWorldChange(PlayerChangedWorldEvent event) { seats.changedWorld(event.getPlayer()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onQuit(PlayerQuitEvent event) { seats.quit(event.getPlayer()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onJoin(PlayerJoinEvent event) { seats.joined(event.getPlayer()); }
}
