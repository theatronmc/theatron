package com.apeyron.theatron.module.content;

import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.inventory.ItemStack;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.DoubleSupplier;

/**
 * Keeps soulbound items through a death by handing them to Paper's native keep list.
 *
 * <p>This is Oraxen's Paper path, and it is stronger than a restoration record. A kept stack never
 * leaves the player's inventory, so there is nothing to restore at respawn, no full-inventory case, no
 * repeated-respawn case, and a disconnect before respawn is covered by Minecraft's own player save.
 * Because the kept items live in the same player file as the rest of the inventory, a crash rolls both
 * back together — there is no second store to fall out of step with, and so nothing ambiguous to
 * quarantine.
 *
 * <p>Runs at HIGHEST so it sees a keepInventory decision made below it, such as a region's: reserving
 * items that the region then also keeps natively would duplicate them. It moves the drop stacks
 * themselves rather than rebuilding them, which preserves the fencing stamp the backpack listener
 * applied at LOWEST.
 */
final class BukkitSoulboundListener implements Listener {
    private final ContentPlan plan;
    private final ContentItemFactory items;
    private final DoubleSupplier sampler;

    BukkitSoulboundListener(ContentPlan plan, ContentItemFactory items) {
        this(plan, items, () -> ThreadLocalRandom.current().nextDouble());
    }

    BukkitSoulboundListener(ContentPlan plan, ContentItemFactory items, DoubleSupplier sampler) {
        this.plan = Objects.requireNonNull(plan, "content plan");
        this.items = Objects.requireNonNull(items, "content item factory");
        this.sampler = Objects.requireNonNull(sampler, "loss sampler");
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onDeath(PlayerDeathEvent event) {
        // keepInventory already keeps everything natively; adding to that would duplicate.
        if (event.getKeepInventory()) return;
        List<ItemStack> kept = new ArrayList<>();
        Iterator<ItemStack> drops = event.getDrops().iterator();
        while (drops.hasNext()) {
            ItemStack stack = drops.next();
            ContentPlan.SoulboundCapability policy = policyFor(stack);
            if (policy == null) continue;
            // Each stack is drawn exactly once per death, as the reference does, and is lost when
            // the draw falls strictly below its loss chance: 0 always keeps, 1 always loses.
            if (sampler.getAsDouble() < policy.loseChance()) continue;
            drops.remove();
            kept.add(stack);
        }
        // Once moved, a stack is no longer a drop, so a second delivery of this event finds nothing
        // to draw again and cannot keep it twice.
        event.getItemsToKeep().addAll(kept);
    }

    private ContentPlan.SoulboundCapability policyFor(ItemStack stack) {
        return plan.capability(items.itemKey(stack), ContentPlan.SoulboundCapability.class).orElse(null);
    }
}
