package com.apeyron.theatron.module.content;

import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryMoveItemEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerQuitEvent;

import java.util.Objects;

/**
 * Paper's side of furniture containers' views, module-scoped like the sessions. A click or drag in a view is decided at
 * {@code HIGHEST} and only ever denied (a backpack going in, an item going where there is no capacity); one that stood is read
 * at {@code MONITOR}, where the view revision moves on and nothing changes. A close, logout, world change or death ends the
 * session and saves what the view holds; automation never reaches a view. Backpacks' views stay the backpack listener's.
 */
final class BukkitContentFurnitureStorageListener implements Listener {
    private final ContentFurnitureStorage storage;

    BukkitContentFurnitureStorageListener(ContentFurnitureStorage storage) {
        this.storage = Objects.requireNonNull(storage, "storage");
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onClick(InventoryClickEvent event) { storage.clicked(event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onDrag(InventoryDragEvent event) { storage.dragged(event); }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onClickSettled(InventoryClickEvent event) {
        if (!event.isCancelled()) storage.settled(event.getWhoClicked(), event.getView());
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onDragSettled(InventoryDragEvent event) {
        if (!event.isCancelled()) storage.settled(event.getWhoClicked(), event.getView());
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onClose(InventoryCloseEvent event) { storage.viewClosed(event.getPlayer(), event.getView()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onQuit(PlayerQuitEvent event) { storage.quit(event.getPlayer()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onWorldChange(PlayerChangedWorldEvent event) { storage.changedWorld(event.getPlayer()); }

    /** Before drops resolve, as a backpack's: a death another plugin cancels still leaves no view open without a session. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void onDeath(PlayerDeathEvent event) { storage.died(event.getEntity()); }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onHopperMove(InventoryMoveItemEvent event) {
        if (!event.isCancelled()) storage.moved(event);
    }
}
