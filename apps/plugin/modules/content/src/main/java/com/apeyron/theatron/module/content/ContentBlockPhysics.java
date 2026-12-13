package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.module.content.ContentBlockPhysicsPolicy.Fluids;
import com.apeyron.theatron.module.content.ContentBlockPhysicsPolicy.Redstone;
import org.bukkit.Bukkit;
import org.bukkit.ExplosionResult;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.inventory.ItemStack;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Every native force that can reach an owned instance meets its profile's explicit policy ({@link ContentBlockPhysicsPolicy}).
 * Server thread only; no {@code BlockPhysicsEvent} listener, since every force here is a discrete event Paper raises anyway.
 * {@code HIGHEST} refuses a force (a cancel, or a cell left out of a list) for any cell {@link ContentBlockRuntime#governed} does
 * not answer for, or beyond the journal's operations left; {@code MONITOR} only observes. A force that stands removes an instance
 * once: its fallback sampled once (none for fire and lava), every cell air, and the removal committed on a later tick if the cell
 * no longer holds it, dropping without a drop event. A piston never moves an instance: identity cannot follow a moved block.
 */
final class ContentBlockPhysics {
    /** Buckets that empty water into the cell they aim at, fish buckets among them. */
    static final Set<Material> WATER_BUCKETS = Set.of(Material.WATER_BUCKET, Material.COD_BUCKET, Material.SALMON_BUCKET,
        Material.PUFFERFISH_BUCKET, Material.TROPICAL_FISH_BUCKET, Material.AXOLOTL_BUCKET, Material.TADPOLE_BUCKET);
    static final Set<Material> FILLED_BUCKETS = filledBuckets();

    /** What removed an instance, and whether its fallback drops: fire and lava burn what they reach. */
    enum Cause {
        PISTON(true), WATER(true), LAVA(false), EXPLOSION(true), FIRE(false);

        final boolean drops;

        Cause(boolean drops) { this.drops = drops; }
    }

    private record Forced(ContentBlockInstance instance, ContentBlockProfile profile, ActiveContentRuntime.Generation generation,
                          List<ItemStack> drops, Cause cause, long window) {}

    private final ContentBlockRuntime blocks;
    private final ContentBlockBreaks breaks;
    private final Logger logger;
    private final ContentBlockBudget budget;
    /** Removals a force made, by the cell it reached, oldest first, until they complete. */
    private final Map<BlockPosition, Forced> forced = new LinkedHashMap<>();
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.FORCES) {
        @Override boolean ready(long window) {
            return !closed && !forced.isEmpty() && forced.values().iterator().next().window() < window;
        }

        @Override boolean pending() { return !closed && !forced.isEmpty(); }

        @Override int run(long window) {
            finish(forced.values().iterator().next());
            return 1;
        }
    };
    private boolean closed;

    ContentBlockPhysics(ContentBlockRuntime blocks, ContentBlockBreaks breaks, Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.breaks = Objects.requireNonNull(breaks, "breaks");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
    }

    /** {@code HIGHEST}: whether a piston's move must be refused: an owned cell it would move, or destroy under {@code immovable},
     * more instances than the journal can record, or an owned air cell a moved block or its head would enter. */
    boolean deniesPiston(Block piston, List<Block> reached, BlockFace direction, boolean extending) {
        Set<UUID> admitted = new HashSet<>();
        for (Block block : reached) {
            if (blocks.guards(block) && !admits(removable(block, profile -> !profile.physics().immovable()), admitted)) return true;
            if (enteredOwnedAir(block.getRelative(direction))) return true;
        }
        return extending && enteredOwnedAir(piston.getRelative(direction));
    }

    void pistonMoved(Block piston, List<Block> reached, BlockFace direction, boolean extending) {
        if (deniesPiston(piston, reached, direction, extending)) {
            List<Block> owned = new ArrayList<>();
            for (Block block : reached) {
                if (blocks.guards(block)) owned.add(block);
                if (enteredOwnedAir(block.getRelative(direction))) owned.add(block.getRelative(direction));
            }
            if (extending && enteredOwnedAir(piston.getRelative(direction))) owned.add(piston.getRelative(direction));
            reopened("a piston", owned);
            return;
        }
        Set<UUID> removed = new HashSet<>();
        List<Block> refused = new ArrayList<>();
        for (Block block : reached) {
            if (!blocks.guards(block)) continue;
            var governed = blocks.governed(block).orElse(null);
            // The other half of an instance this move already removed.
            if (governed != null && removed.contains(governed.instance().instanceId())) continue;
            if (governed == null || !accept(block, governed, Cause.PISTON)) refused.add(block);
            else removed.add(governed.instance().instanceId());
        }
        reopened("a piston", refused);
    }

    private boolean enteredOwnedAir(Block cell) {
        return cell.getType().isAir() && blocks.guards(cell);
    }

    boolean deniesFluid(Block source, Block into) {
        return blocks.guards(into) && fluidOutcome(source, into) == null;
    }

    /** {@code MONITOR}: the flow stands. A waterlog is tolerated; a wash-away removes the instance once (fallback for water only). */
    void fluidFlowed(Block source, Block into) {
        if (!blocks.guards(into)) return;
        Fluids outcome = fluidOutcome(source, into);
        if (outcome == Fluids.WATERLOG) return;
        boolean lava = source.getType() == Material.LAVA;
        if (outcome == Fluids.BREAK && accept(into, blocks.governed(into).orElseThrow(), lava ? Cause.LAVA : Cause.WATER)) return;
        reopened(lava ? "flowing lava" : "flowing water", List.of(into));
    }

    /** What a flowing fluid does to an owned cell: waterlogs it, washes its instance away, or nothing (null, refused). */
    private Fluids fluidOutcome(Block source, Block into) {
        var governed = blocks.governed(into).orElse(null);
        if (governed == null) return null;
        return switch (governed.profile().physics().fluids()) {
            // Only water waterlogs; a double slab or any cell without the property never does.
            case WATERLOG -> source.getType() != Material.LAVA && waterloggable(into) ? Fluids.WATERLOG : null;
            case BREAK -> blocks.recordable(governed.instance()) ? Fluids.BREAK : null;
            case RESIST -> null;
        };
    }

    /** Whether a bucket (a player's or a dispenser's) must be refused: all into an owned or loading cell but water into one that
     * waterlogs. A bucket never removes an instance: Paper destroys what it replaces without an event to account for. */
    boolean deniesBucket(Block cell, Material bucket) {
        if (!blocks.guards(cell)) return false;
        return !(WATER_BUCKETS.contains(bucket) && waterloggable(cell)
            && blocks.governed(cell).filter(governed -> governed.profile().physics().fluids() == Fluids.WATERLOG).isPresent());
    }

    boolean deniesDispense(Block dispenser, ItemStack item) {
        if (!FILLED_BUCKETS.contains(item.getType())) return false;
        BlockFace facing = ContentBlockShapes.facing(dispenser.getBlockData());
        return facing != null && deniesBucket(dispenser.getRelative(facing), item.getType());
    }

    void bucketEmptied(Block cell, Material bucket) {
        if (deniesBucket(cell, bucket)) reopened("a bucket", List.of(cell));
    }

    void dispensed(Block dispenser, ItemStack item) {
        if (deniesDispense(dispenser, item))
            reopened("a dispenser", List.of(dispenser.getRelative(ContentBlockShapes.facing(dispenser.getBlockData()))));
    }

    private static boolean waterloggable(Block cell) {
        var properties = ContentBlockShapes.Native.parse(cell.getBlockData().getAsString()).properties();
        return properties.containsKey("waterlogged") && !"double".equals(properties.get("type"));
    }

    /** {@code HIGHEST}: owned or loading cells this explosion may not remove leave its list: a result that destroys nothing, a
     * blast resistant profile, or more instances than the journal can record. */
    void guardExplosion(List<Block> reached, ExplosionResult result) {
        if (!destroys(result)) {
            reached.removeIf(blocks::guards);
            return;
        }
        Set<UUID> admitted = new HashSet<>();
        reached.removeIf(block -> blocks.guards(block)
            && !admits(removable(block, profile -> !profile.physics().blastResistant()), admitted));
    }

    /** {@code MONITOR}: the explosion stands; each instance it reaches goes once, the list untouched. Inside the event, so its
     * removals are written in one snapshot per chunk when the pass ends. */
    void exploded(List<Block> reached, ExplosionResult result) {
        boolean destroys = destroys(result);
        Set<UUID> removed = new HashSet<>();
        List<Block> refused = new ArrayList<>();
        blocks.batch(() -> {
            for (Block block : reached) {
                if (!blocks.guards(block)) continue;
                // The other cell of an instance this explosion already removed (a door's other half), cleared.
                ContentBlockInstance record = blocks.at(ContentBlockRuntime.position(block)).orElse(null);
                if (record != null && removed.contains(record.instanceId())) continue;
                var governed = blocks.governed(block).orElse(null);
                if (!destroys || governed == null || !explodable(governed.profile()) || !accept(block, governed, Cause.EXPLOSION)) {
                    refused.add(block);
                    continue;
                }
                removed.add(governed.instance().instanceId());
            }
        });
        reopened("an explosion", refused);
    }

    private static boolean destroys(ExplosionResult result) {
        return result == ExplosionResult.DESTROY || result == ExplosionResult.DESTROY_WITH_DECAY;
    }

    static boolean explodable(ContentBlockProfile profile) { return !profile.physics().blastResistant(); }

    boolean deniesBurn(Block block) {
        return blocks.guards(block) && removable(block, profile -> profile.physics().flammable()).isEmpty();
    }

    /** {@code MONITOR}: the burn stands. The instance goes once, without drops, as vanilla burns a block. */
    void burnt(Block block) {
        if (!blocks.guards(block)) return;
        var governed = removable(block, profile -> profile.physics().flammable()).orElse(null);
        if (governed == null || !accept(block, governed, Cause.FIRE)) reopened("fire", List.of(block));
    }

    /** Whether redstone keeps its native effect here: a bulb's always, a governed door's or trapdoor's under {@code allow}. */
    boolean redstoneAllowed(Block block) {
        if (ContentBlockShapes.nativeRedstone(block.getType())) return true;
        return blocks.governed(block).filter(governed -> governed.profile().physics().redstone() == Redstone.ALLOW).isPresent();
    }

    void suppressNativeDrops(Block block, List<ItemStack> drops) {
        if (forced.containsKey(ContentBlockRuntime.position(block)) || blocks.guards(block)) drops.clear();
    }

    private Optional<ContentBlockRuntime.Governed> removable(Block cell, Predicate<ContentBlockProfile> policy) {
        return blocks.governed(cell).filter(governed -> policy.test(governed.profile()) && blocks.recordable(governed.instance()));
    }

    /** One event admits an instance while the journal has an operation left for each (a door's two cells are one). */
    private boolean admits(Optional<ContentBlockRuntime.Governed> governed, Set<UUID> admitted) {
        if (governed.isEmpty()) return false;
        UUID id = governed.get().instance().instanceId();
        return admitted.contains(id) || admitted.size() < blocks.operationsLeft() && admitted.add(id);
    }

    private void reopened(String force, List<Block> cells) {
        if (!cells.isEmpty()) blocks.reopened(force, cells);
    }

    /** The force stands: the instance goes once. False, as it was, when the removal cannot be recorded or the cell cleared. */
    private boolean accept(Block reached, ContentBlockRuntime.Governed governed, Cause cause) {
        ContentBlockInstance instance = governed.instance();
        // Asked per instance: one event may hold more instances than the journal has operations left.
        if (closed || !blocks.recordable(instance)) return false;
        ContentBlockProfile profile = governed.profile();
        List<ItemStack> drops;
        try {
            // Once, as a break without a tool samples it: the fallback, no Silk Touch, no Fortune.
            drops = cause.drops ? profile.breaking().fallback().map(outcome -> breaks.sample(outcome, instance, false, 0)).orElse(List.of())
                : List.of();
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block at " + instance.position() + " could not prepare its drops; it is removed without them",
                failure);
            drops = List.of();
        }
        if (!blocks.beginRemoval(instance)) return false;
        try {
            reached.setType(Material.AIR, false);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block at " + instance.position() + " could not be removed; the force is refused", failure);
            blocks.releaseRemoval(instance);
            return false;
        }
        World world = reached.getWorld();
        for (BlockPosition cell : ContentBlockDoorSlabShapes.cells(instance)) {
            if (cell.equals(instance.position())) continue;
            Block other = world.getBlockAt(cell.x(), cell.y(), cell.z());
            try {
                if (ContentBlockShapes.holds(profile, blocks.at(cell).map(ContentBlockInstance::fingerprint).orElse(""), other.getBlockData()))
                    other.setType(Material.AIR, true);
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "The rest of a custom block at " + cell + " could not be removed; that cell keeps its record", failure);
            }
        }
        forced.put(instance.position(), new Forced(instance, profile, blocks.content().generation(), drops, cause, budget.window()));
        budget.wake();
        return true;
    }

    /** At its turn in the budget: the removal commits, or is released where the cell still holds its instance. */
    private void finish(Forced removal) {
        ContentBlockInstance instance = removal.instance();
        if (forced.get(instance.position()) != removal) return;
        forced.remove(instance.position());
        BlockPosition position = instance.position();
        World world = Bukkit.getWorld(position.worldId());
        if (world == null || !world.isChunkLoaded(position.x() >> 4, position.z() >> 4)) {
            blocks.abandonRemoval(instance);
            logger.warning("A custom block removed by " + removal.cause().name().toLowerCase(java.util.Locale.ROOT) + " at " + position
                + " could not be confirmed before its chunk unloaded; the removal stays recorded as interrupted, and nothing was dropped");
            return;
        }
        if (ContentBlockShapes.holds(removal.profile(), instance.fingerprint(), world.getBlockAt(position.x(), position.y(), position.z())
            .getBlockData())) {
            blocks.releaseRemoval(instance);
            return;
        }
        blocks.commitRemoval(instance);
        breaks.dropWithoutBreaker(world, position, removal.drops());
        for (BlockPosition cell : ContentBlockDoorSlabShapes.cells(instance)) blocks.support().changed(world.getBlockAt(cell.x(), cell.y(), cell.z()));
        blocks.events().broken(instance, Optional.empty(), removal.generation());
    }

    int pending() { return forced.size(); }

    /** Completes every removal a force made now, whatever the budget; afterwards every force on an owned cell is refused. */
    void close() {
        if (closed) return;
        for (Forced removal : List.copyOf(forced.values())) finish(removal);
        closed = true;
    }

    private static Set<Material> filledBuckets() {
        Set<Material> buckets = new HashSet<>(WATER_BUCKETS);
        buckets.add(Material.LAVA_BUCKET);
        buckets.add(Material.POWDER_SNOW_BUCKET);
        return Set.copyOf(buckets);
    }
}
