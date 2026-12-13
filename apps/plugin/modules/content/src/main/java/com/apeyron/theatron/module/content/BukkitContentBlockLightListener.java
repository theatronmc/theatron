package com.apeyron.theatron.module.content;

import org.bukkit.block.BlockState;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPlaceEvent;

import java.util.Objects;

/**
 * Paper's side of the custom blocks' light cells. Server thread. A light cell is replaceable, so any placement may take it; once
 * that placement stands, the record that listed the cell releases it. Nothing here denies or changes an event.
 */
final class BukkitContentBlockLightListener implements Listener {
    private final ContentBlockRuntime blocks;

    BukkitContentBlockLightListener(ContentBlockRuntime blocks) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlace(BlockPlaceEvent event) {
        if (event.isCancelled()) return;
        if (event instanceof BlockMultiPlaceEvent multi) {
            for (BlockState state : multi.getReplacedBlockStates()) blocks.lights().filled(state.getBlock());
        }
        blocks.lights().filled(event.getBlockPlaced());
    }
}
