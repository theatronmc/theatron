package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.chat.ChatPresentation;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.inventory.InventoryView;

/**
 * The item catalogue is never a container: every click and drag while it is open is cancelled,
 * including those in the player's own inventory. A plain left or right click on an item grants one
 * unit through the same path as `/theatron give` (Sprint 184).
 */
final class ContentItemCatalogListener implements Listener {
    private final ContentGrantService grants;
    private final MainThread mainThread;

    ContentItemCatalogListener(ContentGrantService grants, MainThread mainThread) {
        this.grants = grants;
        this.mainThread = mainThread;
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onClick(InventoryClickEvent event) {
        ContentItemCatalogView view = catalogue(event.getView());
        if (view == null) return;
        event.setCancelled(true);
        if (!(event.getWhoClicked() instanceof Player player)) return;
        int slot = event.getRawSlot();
        if (slot < 0 || slot >= ContentItemCatalogView.SIZE) return;
        if (event.getClick() != ClickType.LEFT && event.getClick() != ClickType.RIGHT) return;
        switch (slot) {
            case ContentItemCatalogView.PREVIOUS -> view.previous();
            case ContentItemCatalogView.NEXT -> view.next();
            case ContentItemCatalogView.CLOSE -> close(player, view);
            default -> {
                String key = view.keyAt(slot);
                if (key != null) grant(player, view, key);
            }
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onDrag(InventoryDragEvent event) {
        if (catalogue(event.getView()) != null) event.setCancelled(true);
    }

    private void grant(Player player, ContentItemCatalogView view, String key) {
        // Re-checked per click: a LuckPerms revoke takes effect while the view is open.
        if (!player.hasPermission(ContentItemCatalogCommand.PERMISSION)) {
            player.sendMessage(ChatPresentation.error("You no longer have access to the item inventory."));
            close(player, view);
            return;
        }
        ContentGrantResult result = grants.grant(player, player.getName(), key, 1, 1).result();
        if (result.outcome() != ContentGrantResult.Outcome.SUCCESS) {
            player.sendMessage(result.refusal());
            return;
        }
        // A click is repeated often, so success goes to the action bar rather than chat.
        player.sendActionBar(result.droppedAmount() > 0
            ? ChatPresentation.warning("Inventory full: " + key + " dropped at your feet.")
            : ChatPresentation.success("Received " + key + "."));
    }

    /** Bukkit forbids closing a view from inside its own click event, so the close runs next tick. */
    private void close(Player player, ContentItemCatalogView view) {
        mainThread.later(1, () -> {
            if (catalogue(player.getOpenInventory()) == view) player.closeInventory();
        });
    }

    /** Closes every open catalogue, so no view outlives the listener that guards it. */
    static void closeAll() {
        for (Player player : Bukkit.getOnlinePlayers()) {
            if (catalogue(player.getOpenInventory()) != null) player.closeInventory();
        }
    }

    /** A custom holder has no block-state snapshot, so the plain getHolder() costs nothing here. */
    private static ContentItemCatalogView catalogue(InventoryView view) {
        var top = view == null ? null : view.getTopInventory();
        return top != null && top.getHolder() instanceof ContentItemCatalogView catalogue ? catalogue : null;
    }
}
