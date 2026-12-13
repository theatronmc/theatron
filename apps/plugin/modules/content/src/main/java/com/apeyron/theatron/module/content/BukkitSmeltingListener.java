package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.block.Block;
import org.bukkit.block.TileState;
import org.bukkit.entity.Item;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.Recipe;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Automatic smelting: a break made with a {@code theatron:smelting} tool drops the cooked result of
 * each of its drops, as a furnace would cook it: {@link ContentRecipeRules#cooked} takes the furnace's
 * answer from {@link ContentRecipeRules#cooking}, the resolver the stations use. A drop whose recipe is
 * refused stays raw, exactly as a furnace would refuse to cook it.
 *
 * <p>The drops replaced are the break's own final drops: Paper's {@link BlockDropItemEvent}, which it
 * raises only for an uncancelled break, carrying what it computed with the real tool (Fortune, Silk
 * Touch, the tool's own rules). The reference instead reads the block's drops without the tool, applies
 * a Fortune formula of its own and drops the result while the break can still be cancelled.
 *
 * <p>The tool is taken when the break is final, at {@link BlockBreakEvent} MONITOR, because Paper
 * charges durability before it raises the drop event: a tool that breaks on its last block has already
 * left the hand. Each stack is converted in place, so a later listener that cancels the drops, or removes
 * one, takes the cooked stack with it and nothing is ever dropped twice. Each drop is looked up once and
 * its result is never looked up again, so cooking never chains.
 *
 * <p>A custom block's drops come in Content's {@link ContentBlockDropEvent}, on the tick after the break,
 * when the player's claim may belong to another block; that event carries the breaking tool, which is read
 * instead of the claim.
 */
final class BukkitSmeltingListener implements Listener, AutoCloseable {
    private final ContentPlan plan;
    private final ContentItemFactory items;
    private final ContentRecipeRules rules;
    private final Iterable<Recipe> serverRecipes;
    /** Per player, the block its last uncancelled break with a smelting tool removed, until its drops arrive. */
    private final Map<UUID, BlockKey> pending = new HashMap<>();
    /** Cooked stacks that did not fit in the drop they replaced, dropped only once the drops are final. */
    private final Map<BlockDropItemEvent, List<ItemStack>> overflow = new IdentityHashMap<>();

    BukkitSmeltingListener(ContentPlan plan, ContentItemFactory items) {
        this(plan, items, Bukkit::recipeIterator);
    }

    BukkitSmeltingListener(ContentPlan plan, ContentItemFactory items, Iterable<Recipe> serverRecipes) {
        this.plan = Objects.requireNonNull(plan, "content plan");
        this.items = Objects.requireNonNull(items, "content item factory");
        this.rules = new ContentRecipeRules(plan, items);
        this.serverRecipes = Objects.requireNonNull(serverRecipes, "server recipes");
    }

    /** MONITOR sees the break's final decision; ignoreCancelled is not used, so a refused break clears the claim. */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onBreak(BlockBreakEvent event) {
        UUID player = event.getPlayer().getUniqueId();
        if (event.isCancelled() || !event.isDropItems()
            || !smelts(event.getPlayer().getInventory().getItemInMainHand())) {
            pending.remove(player);
            return;
        }
        pending.put(player, BlockKey.of(event.getBlock()));
    }

    /**
     * HIGH: after anything that edits drops at NORMAL (where the reference acts) and before collectors
     * at HIGHEST (where the reference's harvesting moves drops into the inventory), so collected drops
     * are already cooked.
     */
    @EventHandler(priority = EventPriority.HIGH, ignoreCancelled = true)
    public void onDrops(BlockDropItemEvent event) {
        if (event.isCancelled()) return;
        if (event instanceof ContentBlockDropEvent custom) {
            // A custom block's drops arrive on the tick after its break and carry the tool that broke it; the player's
            // last-break claim may belong to another block by then (area mining breaks many in one tick).
            if (!smelts(custom.tool())) return;
        } else {
            BlockKey opened = pending.remove(event.getPlayer().getUniqueId());
            if (opened == null || !opened.equals(BlockKey.of(event.getBlock()))) return;
        }
        // A block entity's contents (a chest's items, a furnace's input, a campfire's food) spill with its
        // drops, and they are not mining output.
        if (event.getBlockState() instanceof TileState) return;
        List<ItemStack> extra = new ArrayList<>();
        for (Item drop : event.getItems()) {
            List<ItemStack> cooked = rules.cooked(drop.getItemStack(), serverRecipes);
            if (cooked.isEmpty()) continue;
            drop.setItemStack(cooked.get(0));
            extra.addAll(cooked.subList(1, cooked.size()));
        }
        if (!extra.isEmpty()) overflow.put(event, extra);
    }

    /**
     * Not ignoreCancelled: a cancelled event must still release its overflow, and drops none of it. It
     * also ends the break's claim when the drops were cancelled before {@link #onDrops} could take it.
     */
    @EventHandler(priority = EventPriority.MONITOR)
    public void onDropped(BlockDropItemEvent event) {
        if (!(event instanceof ContentBlockDropEvent)) pending.remove(event.getPlayer().getUniqueId());
        List<ItemStack> extra = overflow.remove(event);
        if (extra == null || event.isCancelled()) return;
        Block block = event.getBlock();
        Location centre = block.getLocation().add(0.5, 0.5, 0.5);
        for (ItemStack stack : extra) block.getWorld().dropItem(centre, stack);
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        pending.remove(event.getPlayer().getUniqueId());
    }

    boolean smelts(ItemStack tool) {
        return tool != null && plan.capability(items.itemKey(tool), ContentPlan.SmeltingCapability.class).isPresent();
    }

    @Override
    public void close() {
        pending.clear();
        overflow.clear();
    }

    private record BlockKey(UUID world, int x, int y, int z) {
        static BlockKey of(Block block) {
            return new BlockKey(block.getWorld().getUID(), block.getX(), block.getY(), block.getZ());
        }
    }
}
