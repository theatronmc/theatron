package com.apeyron.theatron.module.content;

import org.bukkit.GameMode;
import org.bukkit.NamespacedKey;
import org.bukkit.block.Block;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.util.BoundingBox;

import java.util.Objects;

/**
 * The display placeables still in worlds from the retired {@code theatron:placeable}: an {@code ItemDisplay} and an
 * {@code Interaction} sharing a placement id. Module-scoped, it only removes: a player's punch on either entity, observed at
 * {@code MONITOR} on the final protection decision (never cancelled here), removes both and drops one of its Item while the
 * active plan still defines it (none in Creative). A custom block is never placed into a cell one occupies ({@link #occupies}).
 */
final class BukkitLegacyPlaceableRemover implements Listener {
    /** The content key the retired placeable tagged its entities with. Retired version 1 display furniture's entities
     * ({@code theatron:furniture_content_key}) are not this remover's: nothing touches them. */
    static final NamespacedKey CONTENT_KEY = new NamespacedKey("theatron", "placed_content_key");

    private final ActiveContentRuntime content;
    private final ContentItemFactory items;

    BukkitLegacyPlaceableRemover(ActiveContentRuntime content, ContentItemFactory items) {
        this.content = Objects.requireNonNull(content, "content");
        this.items = Objects.requireNonNull(items, "content item factory");
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onPunch(EntityDamageByEntityEvent event) {
        // MockBukkit never honours ignoreCancelled: a refused attack removes nothing and drops nothing.
        if (event.isCancelled() || !(event.getDamager() instanceof Player player)) return;
        Entity placed = event.getEntity();
        BukkitPlacedDisplay.Placement placement = BukkitPlacedDisplay.placement(placed, CONTENT_KEY);
        if (placement == null) return;
        ContentPlan plan = content.snapshot();
        ContentPlan.ItemDefinition definition = plan.items().get(placement.resourceKey());
        if (definition != null && player.getGameMode() != GameMode.CREATIVE) {
            placed.getWorld().dropItemNaturally(placed.getLocation(), items.create(plan, definition, 1));
        }
        BukkitPlacedDisplay.remove(placed, CONTENT_KEY, placement);
    }

    /** Whether an entity of a retired display placeable stands in {@code cell} (both are placed at its centre). */
    static boolean occupies(Block cell) {
        return !cell.getWorld().getNearbyEntities(BoundingBox.of(cell), entity ->
            BukkitPlacedDisplay.placement(entity, CONTENT_KEY) != null
                && entity.getLocation().getBlockX() == cell.getX()
                && entity.getLocation().getBlockY() == cell.getY()
                && entity.getLocation().getBlockZ() == cell.getZ()).isEmpty();
    }
}
