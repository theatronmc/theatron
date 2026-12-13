package com.apeyron.theatron.module.content;

import net.kyori.adventure.text.Component;
import org.bukkit.event.Event;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.block.BlockDamageEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.world.ChunkEvent;
import org.bukkit.event.world.ChunkLoadEvent;
import org.bukkit.event.world.ChunkUnloadEvent;
import org.bukkit.event.world.EntitiesLoadEvent;
import org.bukkit.event.world.EntitiesUnloadEvent;

import java.util.Objects;

/**
 * Paper's side of Content's furniture: placement, interaction and removal clicks, chunk and entity loading. Decisions at
 * {@code HIGHEST}, only ever a deny; {@code MONITOR} only observes. Blocking cells are guarded by {@link BukkitContentBlockListener}.
 */
final class BukkitContentFurnitureListener implements Listener {
    private final ContentFurnitureRuntime furniture;

    BukkitContentFurnitureListener(ContentFurnitureRuntime furniture) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
    }

    /** A furniture Item places only as furniture. On an owned barrier a right click is the use, a left click the removal request. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onClick(PlayerInteractEvent event) {
        if (event.getAction() == Action.LEFT_CLICK_BLOCK && event.getClickedBlock() != null) {
            var removal = furniture.clicked(event.getPlayer(), event.getClickedBlock(), event.useInteractedBlock() == Event.Result.DENY);
            if (removal != ContentFurnitureRuntime.Attack.NOT_OURS) event.setUseInteractedBlock(Event.Result.DENY);
            return;
        }
        if (furniture.interactions().clickedBarrier(event)) return;
        if (event.getAction() != Action.RIGHT_CLICK_BLOCK || event.getClickedBlock() == null || event.getHand() == null
            || event.useItemInHand() == Event.Result.DENY) return;
        var placement = furniture.place(event.getPlayer(), event.getHand(), event.getItem(), event.getClickedBlock(),
            event.getBlockFace());
        if (placement == ContentFurnitureRuntime.Placement.NOT_FURNITURE) return;
        event.setUseItemInHand(Event.Result.DENY);
        if (placement == ContentFurnitureRuntime.Placement.RESERVED) {
            event.setUseInteractedBlock(Event.Result.DENY);
            return;
        }
        Component refusal = ContentFurnitureFeedback.placement(placement);
        if (refusal != null) event.getPlayer().sendActionBar(refusal);
    }

    /** Observes only: a barrier use admitted at {@code HIGHEST} that no later plugin denied is one interaction. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onClicked(PlayerInteractEvent event) { furniture.interactions().observed(event); }

    /** A right click on an owned hitbox: admitted, or refused and cancelled; a click protection already refused stays so. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onUse(PlayerInteractEntityEvent event) { furniture.interactions().clickedEntity(event); }

    /** Observes only: a hitbox use admitted at {@code HIGHEST} that no later plugin cancelled is one interaction. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onUsed(PlayerInteractEntityEvent event) { furniture.interactions().observed(event); }

    /** A dig started on an owned barrier (a plugin's, or a client's the click did not stop): the same request, the dig refused. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onDig(BlockDamageEvent event) {
        if (furniture.clicked(event.getPlayer(), event.getBlock(), event.isCancelled()) != ContentFurnitureRuntime.Attack.NOT_OURS)
            event.setCancelled(true);
    }

    /** Last to decide: an owned entity never takes damage, and a player's attack no plugin refused asks for the removal. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onAttack(EntityDamageByEntityEvent event) { furniture.attacked(event); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onChunkLoad(ChunkLoadEvent event) { furniture.chunkLoaded(chunk(event)); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onChunkUnload(ChunkUnloadEvent event) { furniture.chunkUnloaded(chunk(event)); }

    /** Paper loads a chunk's entities apart from its blocks, often after its {@code ChunkLoadEvent}. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onEntitiesLoad(EntitiesLoadEvent event) { furniture.entitiesLoaded(chunk(event)); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onEntitiesUnload(EntitiesUnloadEvent event) { furniture.entitiesUnloaded(chunk(event)); }

    private static ContentBlockInstance.Chunk chunk(ChunkEvent event) {
        return new ContentBlockInstance.Chunk(event.getWorld().getUID(), event.getChunk().getX(), event.getChunk().getZ());
    }
}
