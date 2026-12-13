package com.apeyron.theatron.module.content;

import com.destroystokyo.paper.event.block.BlockDestroyEvent;
import io.papermc.paper.event.entity.EntityInsideBlockEvent;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFertilizeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockGrowEvent;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockSpreadEvent;
import org.bukkit.event.block.LeavesDecayEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.world.StructureGrowEvent;

import java.util.Objects;

/**
 * Paper's side of the support-dependent custom blocks (string, chorus). Server thread; no {@code BlockPhysicsEvent} listener. The
 * guards ({@code HIGHEST}, owned or loading cells only) keep an entity inside a tripwire from pressing it and cancel a
 * {@code BlockDestroyEvent} of the cell (a chorus plant vanilla thinks unsupported), Content's support rule deciding instead.
 * The {@code MONITOR} watches tell {@link ContentBlockSupport} which cells may have changed.
 */
final class BukkitContentBlockSupportListener implements Listener {
    private final ContentBlockRuntime blocks;

    BukkitContentBlockSupportListener(ContentBlockRuntime blocks) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardEntityInside(EntityInsideBlockEvent event) {
        if (blocks.guards(event.getBlock())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardDestroy(BlockDestroyEvent event) {
        if (!blocks.guards(event.getBlock())) return;
        event.setCancelled(true);
        blocks.support().recheck(ContentBlockRuntime.position(event.getBlock()));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBreak(BlockBreakEvent event) {
        // A removal's protection query changes nothing; the removal's own block writes are raised as physics.
        if (!event.isCancelled() && !BukkitContentPlacementEvents.isRemovalPreflight(event)) changed(event.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDestroy(BlockDestroyEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBlockExplosion(BlockExplodeEvent event) { if (!event.isCancelled()) event.blockList().forEach(this::changed); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onEntityExplosion(EntityExplodeEvent event) { if (!event.isCancelled()) event.blockList().forEach(this::changed); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPistonExtend(BlockPistonExtendEvent event) { if (!event.isCancelled()) event.getBlocks().forEach(this::changed); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPistonRetract(BlockPistonRetractEvent event) { if (!event.isCancelled()) event.getBlocks().forEach(this::changed); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onFluid(BlockFromToEvent event) { if (!event.isCancelled()) changed(event.getToBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBurn(BlockBurnEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onFade(BlockFadeEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDecay(LeavesDecayEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onEntity(EntityChangeBlockEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onForm(BlockFormEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onSpread(BlockSpreadEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onGrow(BlockGrowEvent event) { if (!event.isCancelled()) changed(event.getBlock()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onStructure(StructureGrowEvent event) {
        if (!event.isCancelled()) for (BlockState state : event.getBlocks()) changed(state.getBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onFertilize(BlockFertilizeEvent event) {
        if (!event.isCancelled()) for (BlockState state : event.getBlocks()) changed(state.getBlock());
    }

    /** A placement into a replaceable support (snow, grass) replaces it; a multi-placement may replace several. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlace(BlockPlaceEvent event) {
        if (event.isCancelled()) return;
        if (event instanceof BlockMultiPlaceEvent multi) for (BlockState state : multi.getReplacedBlockStates()) changed(state.getBlock());
        changed(event.getBlockPlaced());
    }

    private void changed(Block block) { blocks.support().changed(block); }
}
