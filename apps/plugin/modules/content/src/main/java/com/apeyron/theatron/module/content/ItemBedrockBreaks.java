package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.api.world.WorldBedrockBreakContract;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Player;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.inventory.ItemStack;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.IntSupplier;

/**
 * Bedrock breaking ({@code theatron:bedrock-breaking}). A tool whose Item explicitly enables bedrock breaks it
 * after a bounded dig, only in the Item's allowed worlds and regions and never in its protected layers, and
 * pays the Item's configured durability once the break is real. Content owns the dig because it is held-Item
 * state that ends with the player's hand, life, world and generation; World owns the break, through the same
 * protected player break and job budget as every block operation.
 *
 * <p>Timing uses Paper's own dig events, with no packet library: {@code BlockDamageEvent} is raised when the
 * client starts digging a block, and {@code BlockDamageAbortEvent} when it stops, including when it turns to
 * another block. Vanilla never finishes a dig on bedrock (its destroy progress stays zero), so the client
 * keeps digging until it aborts; after {@code breakTicks} of uninterrupted digging Content asks World to break
 * the block. The dig ends on abort, a dig elsewhere, logout, death, world change, a slot change or swap, the
 * Item leaving the main hand, leaving reach or survival, generation retirement, provider loss and module close;
 * each tick until the break it is checked again. Both dig events are only observed: no other block's hardness,
 * no other tool and no event's instant-break flag changes. One dig per player; one module task runs only while
 * a dig exists. No crack animation is drawn. Server thread only.
 */
final class ItemBedrockBreaks {
    /** Names the break in its causation frame. */
    static final String ABILITY = "theatron:bedrock-breaking";
    /** Eye to block centre, squared: survival reach with a block of slack. A dig from farther away is over. */
    static final double MAX_REACH_SQUARED = 6.0 * 6.0;

    private final ActiveContentRuntime content;
    private final IntSupplier tick;
    private final DoubleSupplier roll;
    private final Consumer<Throwable> failure;
    private final Map<UUID, Dig> digs = new HashMap<>();
    private WorldBedrockBreakContract world;
    private RegionReadContract regions;
    private MainThread main;
    private Registration task;

    /** One player's dig: where, with which Item in which slot, since when, under which policy and generation. */
    private static final class Dig {
        final UUID playerId;
        final UUID worldId;
        final int x, y, z;
        final String itemKey;
        final int slot;
        final int started;
        final ContentPlan.BedrockBreakingCapability policy;
        final ActiveContentRuntime.Generation generation;
        /** World has the break; the dig waits for its outcome and never asks twice. */
        boolean breaking;
        /** What the break's listeners decided about its drops; the chance drop follows it. */
        boolean dropItems;

        Dig(UUID playerId, Block block, String itemKey, int slot, int started,
            ContentPlan.BedrockBreakingCapability policy, ActiveContentRuntime.Generation generation) {
            this.playerId = playerId; this.worldId = block.getWorld().getUID();
            this.x = block.getX(); this.y = block.getY(); this.z = block.getZ();
            this.itemKey = itemKey; this.slot = slot; this.started = started; this.policy = policy; this.generation = generation;
        }
    }

    ItemBedrockBreaks(ActiveContentRuntime content, IntSupplier tick, DoubleSupplier roll, Consumer<Throwable> failure) {
        this.content = Objects.requireNonNull(content, "content");
        this.tick = Objects.requireNonNull(tick, "tick");
        this.roll = Objects.requireNonNull(roll, "roll");
        this.failure = Objects.requireNonNull(failure, "failure");
    }

    /** The break provider came or went. Losing it ends every dig: none may outlive its break path. */
    void bind(WorldBedrockBreakContract provider, MainThread thread) {
        if (provider == null) retireAll();
        this.world = provider;
        this.main = thread;
    }

    /** Regions answer the allowed-region check; without them a tool that names regions breaks nothing. */
    void bindRegions(RegionReadContract reads) { this.regions = reads; }

    /**
     * The player started digging {@code block} (an uncancelled {@code BlockDamageEvent}). Any other dig of theirs
     * ends: a client digs one block at a time. A dig begins only for a survival player whose main hand holds an
     * Item enabling this block, where that Item's policy allows it.
     */
    void start(Player player, Block block) {
        retirePlayer(player.getUniqueId());
        if (world == null || main == null || player.getGameMode() != GameMode.SURVIVAL) return;
        try {
            var generation = content.generation();
            String key = itemKey(player.getInventory().getItemInMainHand());
            var definition = key == null ? null : generation.plan().items().get(key);
            var policy = definition == null ? null
                : definition.capability(ContentPlan.BedrockBreakingCapability.class).orElse(null);
            if (policy == null || !policy.materials().contains(block.getType().getKey().toString()) || !permitted(policy, block))
                return;
            digs.put(player.getUniqueId(), new Dig(player.getUniqueId(), block, key, player.getInventory().getHeldItemSlot(),
                tick.getAsInt(), policy, generation));
            if (task == null) task = main.repeating(1, 1, this::pulse);
        } catch (RuntimeException error) {
            digs.remove(player.getUniqueId());
            report(error);
            stopIfIdle();
        }
    }

    /** Ends digs whose owner is no longer current and hands finished ones to World; runs from the module task. */
    void pulse() {
        int now = tick.getAsInt();
        for (var dig : List.copyOf(digs.values())) {
            if (digs.get(dig.playerId) != dig || dig.breaking) continue;
            try {
                if (!current(dig)) digs.remove(dig.playerId);
                else if (now - dig.started >= dig.policy.breakTicks()) complete(dig);
            } catch (RuntimeException error) {
                digs.remove(dig.playerId);
                report(error);
            }
        }
        stopIfIdle();
    }

    /** The dig lasted its time: the policy is asked again, then World breaks the block on its seam. */
    private void complete(Dig dig) {
        World where = Bukkit.getPlayer(dig.playerId).getWorld();
        if (!where.isChunkLoaded(dig.x >> 4, dig.z >> 4)) { digs.remove(dig.playerId); return; }
        Block block = where.getBlockAt(dig.x, dig.y, dig.z);
        // The block, a region or the policy's layers may have changed while the player dug.
        if (!dig.policy.materials().contains(block.getType().getKey().toString()) || !permitted(dig.policy, block)) {
            digs.remove(dig.playerId);
            return;
        }
        dig.breaking = true;
        var request = new WorldBedrockBreakContract.BreakBedrock(dig.playerId,
            new BlockPosition(dig.worldId, dig.x, dig.y, dig.z), ABILITY);
        world.breakBedrock(request, () -> digs.get(dig.playerId) == dig && current(dig))
            .whenComplete((outcome, error) -> finish(dig, outcome, error));
    }

    /**
     * The break World raised for a dig, seen at MONITOR once every listener has decided. The chance drop follows
     * the break's own drops: a plugin that turned them off gets no bedrock either.
     */
    void observeBreak(BlockBreakEvent event) {
        Dig dig = digs.get(event.getPlayer().getUniqueId());
        Block block = event.getBlock();
        if (dig != null && dig.breaking && block.getWorld().getUID().equals(dig.worldId)
            && block.getX() == dig.x && block.getY() == dig.y && block.getZ() == dig.z) dig.dropItems = event.isDropItems();
    }

    /**
     * Only a real break pays. Paper's own break has already charged the tool's native per-block damage; the
     * Item's configured cost comes on top through {@code ItemStack#damage}, Paper's item-damage path, so
     * Unbreaking and {@code PlayerItemDamageEvent} apply. A tool the break used up pays nothing more. The
     * chance drop comes only when the break kept its drops.
     */
    private void finish(Dig dig, WorldBlockOperationsContract.Outcome outcome, Throwable error) {
        if (digs.get(dig.playerId) == dig) digs.remove(dig.playerId);
        stopIfIdle();
        if (error != null) { report(error); return; }
        if (outcome.outcome() != AbilityOutcome.APPLIED) return;
        Player player = Bukkit.getPlayer(dig.playerId);
        if (player == null) return;
        try {
            ItemStack held = player.getInventory().getItem(dig.slot);
            if (dig.policy.toolDamage() > 0 && dig.itemKey.equals(itemKey(held))) held.damage(dig.policy.toolDamage(), player);
            World where = Bukkit.getWorld(dig.worldId);
            if (where != null && dig.dropItems && drops(dig.policy.dropChance(), roll.getAsDouble()))
                where.dropItemNaturally(new Location(where, dig.x + .5, dig.y + .5, dig.z + .5), new ItemStack(Material.BEDROCK));
        } catch (RuntimeException failed) { report(failed); }
    }

    /** An exact probability: a roll in [0, 1) below the chance. Zero never drops, one always does. */
    static boolean drops(double chance, double roll) { return roll < chance; }

    /**
     * The world's lowest {@code floorLayers} layers from its minimum height, and the {@code ceilingLayers} layers
     * under the top of its logical height, where the nether's bedrock roof ends.
     */
    static boolean protectedLayer(ContentPlan.BedrockBreakingCapability policy, int y, int minHeight, int logicalHeight) {
        int top = minHeight + logicalHeight - 1;
        return y < minHeight + policy.floorLayers() || y <= top && y > top - policy.ceilingLayers();
    }

    /** Still this player's dig: online, alive, in survival, in its world, within reach, the same Item in the same slot and generation. */
    private boolean current(Dig dig) {
        if (world == null || content.generation() != dig.generation) return false;
        Player player = Bukkit.getPlayer(dig.playerId);
        if (player == null || !player.isOnline() || player.isDead() || player.getGameMode() != GameMode.SURVIVAL
            || !player.getWorld().getUID().equals(dig.worldId)) return false;
        var inventory = player.getInventory();
        if (inventory.getHeldItemSlot() != dig.slot || !dig.itemKey.equals(itemKey(inventory.getItemInMainHand()))) return false;
        var eye = player.getEyeLocation();
        double dx = eye.getX() - (dig.x + .5), dy = eye.getY() - (dig.y + .5), dz = eye.getZ() - (dig.z + .5);
        return dx * dx + dy * dy + dz * dz <= MAX_REACH_SQUARED;
    }

    /** The Item's worlds, protected layers and regions. A region that cannot be answered allows nothing. */
    private boolean permitted(ContentPlan.BedrockBreakingCapability policy, Block block) {
        World where = block.getWorld();
        if (!policy.worlds().contains(where.getName())) return false;
        if (protectedLayer(policy, block.getY(), where.getMinHeight(), where.getLogicalHeight())) return false;
        if (policy.regions().isEmpty()) return true;
        RegionReadContract reads = regions;
        if (reads == null) return false;
        var position = new BlockPosition(where.getUID(), block.getX(), block.getY(), block.getZ());
        for (String region : policy.regions()) {
            try {
                if (reads.contains(new RuntimeResourceReference(RegionReadContract.REGION_KIND, region), position)) return true;
            } catch (RuntimeException unavailable) { /* An unknown region allows nothing; another may still allow it. */ }
        }
        return false;
    }

    private String itemKey(ItemStack stack) {
        return stack == null || stack.getType().isAir() || stack.getAmount() < 1 ? null : content.itemKey(stack);
    }

    /** Abort, a dig elsewhere, logout, death, world change, a slot change or a hand swap. */
    void retirePlayer(UUID player) {
        digs.remove(player);
        stopIfIdle();
    }

    /** Publication retires the generation that started every dig. */
    void retireAll() {
        digs.clear();
        stopIfIdle();
    }

    void close() {
        retireAll();
        world = null;
        regions = null;
        main = null;
    }

    boolean digging(UUID player) { return digs.containsKey(player); }

    private void stopIfIdle() {
        if (!digs.isEmpty() || task == null) return;
        Registration running = task;
        task = null;
        try { running.close(); }
        catch (RuntimeException error) { report(error); }
    }

    private void report(Throwable error) {
        try { failure.accept(error); }
        catch (RuntimeException ignored) { /* Diagnostics cannot keep a dig alive. */ }
    }
}
