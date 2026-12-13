package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.entity.Player;
import org.bukkit.event.Event;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;

import java.util.List;
import java.util.Objects;

/** Separates protection-compatible placement preflight from successful Content placement. */
final class BukkitContentPlacementEvents {
    private BukkitContentPlacementEvents() {}

    static boolean isPreflight(BlockPlaceEvent event) {
        return event instanceof com.apeyron.theatron.api.content.ContentPlacementPreflight;
    }

    /**
     * A placement's protection query naming every replaced cell: one {@code BlockPlaceEvent} for a single cell, one
     * {@code BlockMultiPlaceEvent} for several, each a {@link com.apeyron.theatron.api.content.ContentPlacementPreflight} that
     * gameplay observers ignore. {@code canBuild} is the server's own rule for every cell.
     */
    static BlockPlaceEvent preflight(List<BlockState> replaced, Block against, ItemStack item, Player player, boolean canBuild,
                                     EquipmentSlot hand) {
        return replaced.size() == 1
            ? new Preflight(replaced.get(0).getBlock(), replaced.get(0), against, item, player, canBuild, hand)
            : new MultiPreflight(replaced, against, item, player, canBuild, hand);
    }

    /** A removal's protection query for one cell: a real {@code BlockBreakEvent} dropping nothing, which gameplay observers
     * ignore ({@link com.apeyron.theatron.api.content.ContentRemovalPreflight}). */
    static BlockBreakEvent removal(Block cell, Player player) {
        RemovalPreflight event = new RemovalPreflight(cell, player);
        event.setDropItems(false);
        event.setExpToDrop(0);
        return event;
    }

    static boolean isRemovalPreflight(BlockBreakEvent event) {
        return event instanceof com.apeyron.theatron.api.content.ContentRemovalPreflight;
    }

    static void completed(Player player, ItemStack item, Location location) {
        Bukkit.getPluginManager().callEvent(new Placed(player, item, location));
    }

    static final class Placed extends Event {
        private static final HandlerList HANDLERS = new HandlerList();

        private final Player player;
        private final ItemStack item;
        private final Location location;

        private Placed(Player player, ItemStack item, Location location) {
            this.player = Objects.requireNonNull(player, "placement player");
            this.item = Objects.requireNonNull(item, "placement item").clone();
            this.location = Objects.requireNonNull(location, "placement location").clone();
        }

        Player player() { return player; }
        ItemStack item() { return item.clone(); }
        Location location() { return location.clone(); }

        @Override public HandlerList getHandlers() { return HANDLERS; }
        public static HandlerList getHandlerList() { return HANDLERS; }
    }

    private static final class Preflight extends BlockPlaceEvent implements com.apeyron.theatron.api.content.ContentPlacementPreflight {
        private Preflight(
            Block placed,
            BlockState replaced,
            Block against,
            ItemStack item,
            Player player,
            boolean canBuild,
            org.bukkit.inventory.EquipmentSlot hand
        ) {
            super(placed, replaced, against, item, player, canBuild, hand);
        }
    }

    /** No handler list of its own: every {@code BlockPlaceEvent} listener sees it. */
    private static final class MultiPreflight extends BlockMultiPlaceEvent
        implements com.apeyron.theatron.api.content.ContentPlacementPreflight {
        private MultiPreflight(List<BlockState> replaced, Block against, ItemStack item, Player player, boolean canBuild,
                               EquipmentSlot hand) {
            super(replaced, against, item, player, canBuild, hand);
        }
    }

    /** No handler list of its own: every {@code BlockBreakEvent} listener sees it. */
    private static final class RemovalPreflight extends BlockBreakEvent implements com.apeyron.theatron.api.content.ContentRemovalPreflight {
        private RemovalPreflight(Block cell, Player player) {
            super(cell, player);
        }
    }
}
