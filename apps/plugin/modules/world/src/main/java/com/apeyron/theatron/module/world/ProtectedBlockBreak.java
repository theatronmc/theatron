package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import java.util.EnumSet;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Stream;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Player;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.inventory.ItemStack;

/**
 * The one per-block decision behind every World block operation. Nothing here loads a chunk,
 * trusts a captured material or decides protection itself: the player's own break raises Paper's
 * {@code BlockBreakEvent}, so every protection plugin decides exactly as it would for a normal
 * break, and Paper applies native drops and tool durability once. Public only so fixtures in other
 * Gradle projects can build a runtime; other modules reach this through the World contract.
 */
public final class ProtectedBlockBreak {
    /** Whether the held tool harvests the block natively. Paper answers with {@code Block#isPreferredTool}. */
    @FunctionalInterface public interface ToolRule { boolean harvestable(Block block, ItemStack tool); }

    /** What one visit did: the block changed, or why it was skipped. */
    enum Result { CHANGED, DENIED, STALE, UNLOADED, INELIGIBLE }

    /**
     * Blocks no tool may break here, whatever the tool rule or another plugin says: Paper's player
     * break does not refuse unbreakable blocks by itself. Test blocks exist only on newer targets.
     */
    static final Set<Material> UNBREAKABLE = unbreakable();

    private ProtectedBlockBreak() {}

    /** Air, liquids and bubble columns are never selected: there is nothing to break. */
    static boolean candidate(Material material) {
        return !material.isAir() && material != Material.WATER && material != Material.LAVA && material != Material.BUBBLE_COLUMN;
    }

    static Result attempt(Player player, World world, int x, int y, int z, Material captured, ItemStack tool,
                          ToolRule tools, Predicate<Material> selectable, AbilityCausation frame) {
        if (!world.isChunkLoaded(x >> 4, z >> 4)) return Result.UNLOADED;
        Block block = world.getBlockAt(x, y, z);
        Material current = block.getType();
        if (current != captured) return Result.STALE;
        if (UNBREAKABLE.contains(current) || !selectable.test(current) || !tools.harvestable(block, tool)) return Result.INELIGIBLE;
        return playerBreak(player, block, frame);
    }

    /**
     * Bedrock, for the one request that may break it: a tool whose Item explicitly enables bedrock, after its
     * timed dig. Nothing else in {@link #UNBREAKABLE} is ever broken, and {@link #attempt} still refuses bedrock
     * for every other request. No tool rule applies: no tool harvests bedrock natively, so the Item's own
     * enablement is the rule. Protection, drops and durability stay Paper's, as for any break.
     */
    static Result attemptBedrock(Player player, World world, int x, int y, int z, AbilityCausation frame) {
        if (!world.isChunkLoaded(x >> 4, z >> 4)) return Result.UNLOADED;
        Block block = world.getBlockAt(x, y, z);
        if (block.getType() != Material.BEDROCK) return Result.STALE;
        return playerBreak(player, block, frame);
    }

    private static Result playerBreak(Player player, Block block, AbilityCausation frame) {
        // Inside the generated frame, so every listener of the break sees it as generated.
        boolean broken = AbilityCausation.within(frame, () -> player.breakBlock(block));
        return broken ? Result.CHANGED : Result.DENIED;
    }

    /**
     * An explosion's break of one block (Ticket 10): the same gates as {@link #attempt} but no tool, and
     * the same decision, a {@code BlockBreakEvent} for that block and player raised inside the job's
     * causation frame. An explosion holds no tool, so World raises the event itself rather than breaking
     * with whatever the player happens to hold: no durability is spent and the block drops what a
     * tool-less break drops, unless a listener turned drops off.
     */
    static Result blast(Player player, World world, int x, int y, int z, Material captured, AbilityCausation frame) {
        if (!world.isChunkLoaded(x >> 4, z >> 4)) return Result.UNLOADED;
        Block block = world.getBlockAt(x, y, z);
        Material current = block.getType();
        if (current != captured) return Result.STALE;
        if (UNBREAKABLE.contains(current)) return Result.INELIGIBLE;
        return AbilityCausation.within(frame, () -> {
            var event = new BlockBreakEvent(block, player);
            Bukkit.getPluginManager().callEvent(event);
            if (event.isCancelled()) return Result.DENIED;
            // A listener that changed the block has decided it; nothing else is broken in its place.
            if (block.getType() != current) return Result.STALE;
            if (event.isDropItems()) block.breakNaturally();
            else block.setType(Material.AIR);
            return Result.CHANGED;
        });
    }

    private static Set<Material> unbreakable() {
        var materials = EnumSet.of(Material.BEDROCK, Material.BARRIER, Material.LIGHT, Material.NETHER_PORTAL,
            Material.END_PORTAL, Material.END_PORTAL_FRAME, Material.END_GATEWAY, Material.REINFORCED_DEEPSLATE,
            Material.COMMAND_BLOCK, Material.CHAIN_COMMAND_BLOCK, Material.REPEATING_COMMAND_BLOCK,
            Material.STRUCTURE_BLOCK, Material.STRUCTURE_VOID, Material.JIGSAW, Material.MOVING_PISTON);
        Stream.of("TEST_BLOCK", "TEST_INSTANCE_BLOCK").map(Material::getMaterial).filter(java.util.Objects::nonNull).forEach(materials::add);
        return java.util.Collections.unmodifiableSet(materials);
    }
}
