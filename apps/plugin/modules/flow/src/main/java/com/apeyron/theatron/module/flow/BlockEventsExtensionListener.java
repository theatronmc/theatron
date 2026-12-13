package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Kind;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Occurrence;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;

/** Paper normalization stays in the owning module, including cancellation policy. */
final class BlockEventsExtensionListener implements Listener {
    private final BlockEventsExtensionRuntime runtime;
    BlockEventsExtensionListener(BlockEventsExtensionRuntime runtime) { this.runtime = runtime; }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onBreak(BlockBreakEvent event) {
        if (event instanceof com.apeyron.theatron.api.content.ContentRemovalPreflight) return;
        runtime.emit(new Occurrence(Kind.BREAK, event.getPlayer().getUniqueId(), event.getBlock().getType().getKey().toString(), position(event.getBlock())));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPlace(BlockPlaceEvent event) {
        if (event instanceof com.apeyron.theatron.api.content.ContentPlacementPreflight || !event.canBuild()) return;
        runtime.emit(new Occurrence(Kind.PLACE, event.getPlayer().getUniqueId(), event.getBlockPlaced().getType().getKey().toString(), position(event.getBlockPlaced())));
    }
    /** Respect block-use denial independently of item-use denial; never override protection. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onClick(org.bukkit.event.player.PlayerInteractEvent event) {
        var block = event.getClickedBlock();
        if (block == null || event.getHand() != org.bukkit.inventory.EquipmentSlot.HAND
            || event.useInteractedBlock() == org.bukkit.event.Event.Result.DENY) return;
        Kind kind = switch (event.getAction()) {
            case LEFT_CLICK_BLOCK -> Kind.LEFT_CLICK;
            case RIGHT_CLICK_BLOCK -> Kind.RIGHT_CLICK;
            default -> null;
        };
        if (kind != null) runtime.emit(new Occurrence(kind, event.getPlayer().getUniqueId(), block.getType().getKey().toString(), position(block)));
    }

    private static com.apeyron.theatron.api.world.BlockPosition position(org.bukkit.block.Block block) {
        return new com.apeyron.theatron.api.world.BlockPosition(block.getWorld().getUID(), block.getX(), block.getY(), block.getZ());
    }

}
