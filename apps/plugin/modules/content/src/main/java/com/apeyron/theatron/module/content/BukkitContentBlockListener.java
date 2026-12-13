package com.apeyron.theatron.module.content;

import io.papermc.paper.event.block.BlockBreakBlockEvent;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockBurnEvent;
import org.bukkit.event.block.BlockDamageAbortEvent;
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.block.BlockDispenseEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.block.BlockExplodeEvent;
import org.bukkit.event.block.BlockFadeEvent;
import org.bukkit.event.block.BlockFertilizeEvent;
import org.bukkit.event.block.BlockFormEvent;
import org.bukkit.event.block.BlockFromToEvent;
import org.bukkit.event.block.BlockGrowEvent;
import org.bukkit.event.block.BlockIgniteEvent;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPistonExtendEvent;
import org.bukkit.event.block.BlockPistonRetractEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.BlockRedstoneEvent;
import org.bukkit.event.block.BlockSpreadEvent;
import org.bukkit.event.block.SpongeAbsorbEvent;
import org.bukkit.event.entity.EntityChangeBlockEvent;
import org.bukkit.event.entity.EntityExplodeEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemDamageEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.event.world.ChunkUnloadEvent;
import org.bukkit.event.world.StructureGrowEvent;

import java.util.Objects;

/**
 * Paper's side of Content's custom blocks: placement from a right click, the owned-cell guard, forces, breaks and chunk-scoped
 * loading. Server thread. Decisions are made at {@code LOWEST} and {@code HIGHEST} and only ever deny (a cancel, a cell left
 * out of a list, a held current); {@code MONITOR} only observes, and a change Content refused that a later plugin reopened is
 * left to the conflict path. No {@code BlockPhysicsEvent} listener: it would cost every physics update of the server, so every
 * policy rides on a discrete event, and what neighbour updates change on a shape is tolerated by its fingerprint.
 */
final class BukkitContentBlockListener implements Listener {
    private final ContentBlockRuntime blocks;

    BukkitContentBlockListener(ContentBlockRuntime blocks) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
    }

    /** One handler, fixed order: a click first meets the instance's native-use policy, then a held Item reserves its placement. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onClick(PlayerInteractEvent event) {
        blocks.interactions().admit(event);
        if (event.getAction() != Action.RIGHT_CLICK_BLOCK || event.getClickedBlock() == null || event.getHand() == null
            || event.useItemInHand() == Event.Result.DENY) return;
        var placement = blocks.place(event.getPlayer(), event.getHand(), event.getItem(), event.getClickedBlock(),
            event.getBlockFace(), event.getClickedPosition());
        if (placement == ContentBlockRuntime.Placement.NOT_PLACEABLE) return;
        // A block Item places only as its custom block: its carrier's own placement or use never runs.
        event.setUseItemInHand(Event.Result.DENY);
        if (placement == ContentBlockRuntime.Placement.RESERVED) {
            event.setUseInteractedBlock(Event.Result.DENY);
            blocks.interactions().deniedByContent(event);
        }
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onInteraction(PlayerInteractEvent event) { blocks.interactions().observed(event); }

    /** A cell no profile governs is never used natively, and an operator's debug stick never reaches an owned cell; a governed
     * instance's native use is its profile's, at HIGHEST. No tillable block is a backing, so a hoe (no event) never reaches one. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void guardUse(PlayerInteractEvent event) {
        if (event.getAction() != Action.RIGHT_CLICK_BLOCK || event.getClickedBlock() == null
            || !blocks.guards(event.getClickedBlock())) return;
        // Furniture decides the use of its own barrier at HIGHEST, reading protection's answer: never pre-empted here.
        if (blocks.governed(event.getClickedBlock()).isEmpty() && !blocks.othersUse(event.getClickedBlock()))
            event.setUseInteractedBlock(Event.Result.DENY);
        // An operator's debug stick rewrites the clicked block's native state without any event: never an owned cell's.
        if (event.getItem() != null && event.getItem().getType() == Material.DEBUG_STICK) {
            event.setUseInteractedBlock(Event.Result.DENY);
            event.setUseItemInHand(Event.Result.DENY);
        }
    }

    /** The one redstone handler: a new current held at the old one changes no owned door, trapdoor or observer unless the profile
     * allows redstone. Bulbs keep their native redstone (1.21.4 raises no event before toggling one); what nothing announces is
     * tolerated by the shape's fingerprint. A current a later plugin lets through stands, as any unreported change. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardRedstone(BlockRedstoneEvent event) {
        Block block = event.getBlock();
        if (event.getNewCurrent() != event.getOldCurrent() && blocks.guards(block) && !blocks.physics().redstoneAllowed(block))
            event.setNewCurrent(event.getOldCurrent());
    }

    /** A bucket into an owned or loading cell: refused, except water into a cell whose profile waterlogs. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardBucket(PlayerBucketEmptyEvent event) {
        if (blocks.physics().deniesBucket(event.getBlock(), event.getBucket())) event.setCancelled(true);
    }

    /** {@code MONITOR}, observe only: a bucket Content refused that a later plugin reopened stands, with a diagnostic. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onBucket(PlayerBucketEmptyEvent event) {
        if (!event.isCancelled()) blocks.physics().bucketEmptied(event.getBlock(), event.getBucket());
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardDispense(BlockDispenseEvent event) {
        if (blocks.physics().deniesDispense(event.getBlock(), event.getItem())) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDispense(BlockDispenseEvent event) {
        if (!event.isCancelled()) blocks.physics().dispensed(event.getBlock(), event.getItem());
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardFertilize(BlockFertilizeEvent event) {
        event.getBlocks().removeIf(state -> blocks.guards(state.getBlock()));
    }

    /** First, so other plugins see a break Content cannot account for already cancelled. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void guardBreakFirst(BlockBreakEvent event) { if (blocks.breaks().deniesBreak(event)) event.setCancelled(true); }

    /** Last to decide: a break Content cannot account for is cancelled; any other of an instance has its own drops turned off. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardBreak(BlockBreakEvent event) { blocks.breaks().decide(event); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBreak(BlockBreakEvent event) { blocks.breaks().accept(event); }

    @EventHandler(priority = EventPriority.LOWEST)
    public void suppressNativeWear(PlayerItemDamageEvent event) { blocks.breaks().suppressNativeWear(event); }

    /** First, so no collector or drop editor sees the backing's own drops of a break Content accepted. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void suppressNativeDropsFirst(BlockDropItemEvent event) { blocks.breaks().suppressNativeDrops(event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void suppressNativeDrops(BlockDropItemEvent event) { blocks.breaks().suppressNativeDrops(event); }
    /** The client started digging: an instance's rule times the dig. Last, so a protection plugin's cancel is seen. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onDig(BlockDamageEvent event) { blocks.breaks().startDig(event); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDigAbort(BlockDamageAbortEvent event) { blocks.breaks().endDig(event.getPlayer().getUniqueId()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onQuit(PlayerQuitEvent event) {
        blocks.breaks().endDig(event.getPlayer().getUniqueId());
        blocks.interactions().forget(event.getPlayer().getUniqueId());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDeath(PlayerDeathEvent event) { blocks.breaks().endDig(event.getEntity().getUniqueId()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onWorldChange(PlayerChangedWorldEvent event) { blocks.breaks().endDig(event.getPlayer().getUniqueId()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onHeldSlot(PlayerItemHeldEvent event) { if (!event.isCancelled()) blocks.breaks().endDig(event.getPlayer().getUniqueId()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onSwapHands(PlayerSwapHandItemsEvent event) { if (!event.isCancelled()) blocks.breaks().endDig(event.getPlayer().getUniqueId()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onDrop(PlayerDropItemEvent event) { if (!event.isCancelled()) blocks.breaks().endDig(event.getPlayer().getUniqueId()); }

    /** Another placement into an owned or loading cell. Content's own commit event passes, unless a listener took its Item: then
     * it is refused here, before any observer (Flow's block events among them) sees a placement that will not stand. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardPlace(BlockPlaceEvent event) {
        if (blocks.commitLosesItem(event)) { event.setCancelled(true); return; }
        if (event instanceof BlockMultiPlaceEvent multi) {
            for (BlockState state : multi.getReplacedBlockStates()) {
                if (refusesPlacement(state.getBlock())) { event.setCancelled(true); return; }
            }
        }
        if (refusesPlacement(event.getBlockPlaced())) event.setCancelled(true);
    }

    private boolean refusesPlacement(Block cell) {
        return blocks.guards(cell) && !blocks.yieldsTo(cell);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlace(BlockPlaceEvent event) {
        if (!event.isCancelled()) blocks.placedOver(event);
    }

    /** A piston never moves an owned instance; one destroying an instance that is not immovable is let through. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardPistonExtend(BlockPistonExtendEvent event) {
        if (blocks.physics().deniesPiston(event.getBlock(), event.getBlocks(), event.getDirection(), true)) event.setCancelled(true);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardPistonRetract(BlockPistonRetractEvent event) {
        if (blocks.physics().deniesPiston(event.getBlock(), event.getBlocks(), event.getDirection(), false)) event.setCancelled(true);
    }

    /** A fluid enters an owned cell only to waterlog it or wash it away, as its profile says. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardFluid(BlockFromToEvent event) {
        if (blocks.physics().deniesFluid(event.getBlock(), event.getToBlock())) event.setCancelled(true);
    }

    /** Only an instance that is not blast resistant stays in an explosion's list; every other block stays. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardBlockExplosion(BlockExplodeEvent event) { blocks.physics().guardExplosion(event.blockList(), event.getExplosionResult()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardEntityExplosion(EntityExplodeEvent event) { blocks.physics().guardExplosion(event.blockList(), event.getExplosionResult()); }

    /** Fire burns an owned instance away only when its profile is flammable. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardBurn(BlockBurnEvent event) { if (blocks.physics().deniesBurn(event.getBlock())) event.setCancelled(true); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardIgnite(BlockIgniteEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardSpread(BlockSpreadEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardForm(BlockFormEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardFade(BlockFadeEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardGrow(BlockGrowEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardEntity(EntityChangeBlockEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardSponge(SpongeAbsorbEvent event) { cancel(event.getBlock(), event); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void guardStructure(StructureGrowEvent event) {
        event.getBlocks().removeIf(state -> blocks.guards(state.getBlock()));
    }

    // ---- A force that stood, once every plugin has decided: observed, never changed.

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPistonExtend(BlockPistonExtendEvent event) {
        if (!event.isCancelled()) blocks.physics().pistonMoved(event.getBlock(), event.getBlocks(), event.getDirection(), true);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPistonRetract(BlockPistonRetractEvent event) {
        if (!event.isCancelled()) blocks.physics().pistonMoved(event.getBlock(), event.getBlocks(), event.getDirection(), false);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onFluid(BlockFromToEvent event) {
        if (!event.isCancelled()) blocks.physics().fluidFlowed(event.getBlock(), event.getToBlock());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBlockExplosion(BlockExplodeEvent event) {
        if (!event.isCancelled()) blocks.physics().exploded(event.blockList(), event.getExplosionResult());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onEntityExplosion(EntityExplodeEvent event) {
        if (!event.isCancelled()) blocks.physics().exploded(event.blockList(), event.getExplosionResult());
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onBurn(BlockBurnEvent event) { if (!event.isCancelled()) blocks.physics().burnt(event.getBlock()); }

    /** First, so no drop editor sees a piston's or water's native drops of an owned cell, sampled from the state before the force. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void suppressForcedDropsFirst(BlockBreakBlockEvent event) { blocks.physics().suppressNativeDrops(event.getBlock(), event.getDrops()); }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void suppressForcedDrops(BlockBreakBlockEvent event) { blocks.physics().suppressNativeDrops(event.getBlock(), event.getDrops()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onChunkLoad(ChunkLoadEvent event) {
        blocks.chunkLoaded(new ContentBlockInstance.Chunk(event.getWorld().getUID(), event.getChunk().getX(), event.getChunk().getZ()));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onChunkUnload(ChunkUnloadEvent event) {
        blocks.chunkUnloaded(new ContentBlockInstance.Chunk(event.getWorld().getUID(), event.getChunk().getX(), event.getChunk().getZ()));
    }

    private void cancel(Block block, org.bukkit.event.Cancellable event) {
        if (blocks.guards(block)) event.setCancelled(true);
    }
}
