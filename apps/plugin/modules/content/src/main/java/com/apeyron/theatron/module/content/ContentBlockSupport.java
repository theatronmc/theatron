package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.inventory.ItemStack;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Support loss of the custom blocks that stand on a support (string, chorus and door, a door checked as one instance from its
 * lower half). Server thread only. No physics listener: the events that change a cell tell this class that what stands on it may
 * have lost its support ({@link BukkitContentBlockSupportListener}), and so does Content when it removes an instance this way,
 * so a stacked column follows. A change no event reports is not seen here: a chorus plant's own survival check raises
 * {@code BlockDestroyEvent}; a tripwire floats until its chunk is reconciled. The check reads the world on a later tick, as one
 * unit of the shared budget; a lost support removes the instance once, its fallback sampled once and dropped without a drop event,
 * and the cell above is checked next. A journal that cannot record it puts the check off: every second, 30 times.
 */
final class ContentBlockSupport {
    static final long RETRY_TICKS = 20;
    static final int MAX_ATTEMPTS = 30;

    private enum Result { SETTLED, REMOVED, LATER }

    private record Due(int attempts, long window) {}

    private final ContentBlockRuntime blocks;
    private final ContentBlockBreaks breaks;
    private final ActiveContentRuntime content;
    private final MainThread main;
    private final Logger logger;
    private final ContentBlockBudget budget;
    /** Cells to check from the next tick on, oldest first. */
    private final Map<BlockPosition, Due> due = new LinkedHashMap<>();
    private final Map<BlockPosition, Integer> waiting = new LinkedHashMap<>();
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.SUPPORT) {
        @Override boolean ready(long window) {
            return !closed && !due.isEmpty() && due.values().iterator().next().window() < window;
        }

        @Override boolean pending() { return !closed && !due.isEmpty(); }

        @Override int run(long window) {
            var first = due.entrySet().iterator().next();
            BlockPosition position = first.getKey();
            int attempts = first.getValue().attempts();
            due.remove(position);
            return switch (check(position)) {
                case REMOVED -> 1;
                case LATER -> {
                    putOff(position, attempts + 1);
                    yield 0;
                }
                case SETTLED -> 0;
            };
        }
    };
    private Registration retry;
    private boolean closed;

    ContentBlockSupport(ContentBlockRuntime blocks, ContentBlockBreaks breaks, ActiveContentRuntime content, MainThread main,
                        Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.breaks = Objects.requireNonNull(breaks, "breaks");
        this.content = Objects.requireNonNull(content, "content");
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
    }

    /** Something happened to {@code cell}: an instance standing on it is checked on a later tick. */
    void changed(Block cell) {
        if (closed) return;
        if (cell.getY() + 1 >= cell.getWorld().getMaxHeight()) return;
        Block above = cell.getRelative(BlockFace.UP);
        // Only a tripwire, a chorus plant or a door can depend on its support: any other cell costs nothing more.
        Material type = above.getType();
        if (!ContentBlockSupportShapes.supportBacking(type) && !ContentBlockDoorSlabShapes.doorBacking(type)) return;
        BlockPosition position = ContentBlockRuntime.position(above);
        if (blocks.ownership(position) == ContentBlockRuntime.Ownership.NONE) return;
        enqueue(position, 0);
    }

    /** The native game was about to destroy this owned cell itself (a chorus plant it thinks unsupported): Content decides. */
    void recheck(BlockPosition position) {
        if (!closed) enqueue(position, 0);
    }

    int queued() { return due.size() + waiting.size(); }

    /** Whether a check of {@code position} is queued or put off: a reported change of its support. */
    boolean queuedFor(BlockPosition position) { return due.containsKey(position) || waiting.containsKey(position); }

    private void enqueue(BlockPosition position, int attempts) {
        due.putIfAbsent(position, new Due(attempts, budget.window()));
        budget.wake();
    }

    private Result check(BlockPosition position) {
        World world = Bukkit.getWorld(position.worldId());
        // Nothing can be seen or changed in an unloaded chunk; its next load is reconciliation's.
        if (world == null || !world.isChunkLoaded(position.x() >> 4, position.z() >> 4)) return Result.SETTLED;
        if (blocks.ownership(position) == ContentBlockRuntime.Ownership.NONE) return Result.SETTLED;
        ContentBlockInstance instance = blocks.at(position).orElse(null);
        // Its records are still being read, or the journal cannot say yet: asked again later.
        if (instance == null) return Result.LATER;
        // A door is checked as one instance, from its lower half.
        if (!instance.root().equals(position)) return check(instance.root());
        if (instance.status() == ContentBlockInstance.Status.CHANGING) return Result.LATER;
        // Pending: its commit checks the support itself. Removing: it is going already. Interrupted evidence stays.
        if (instance.status() != ContentBlockInstance.Status.COMMITTED) return Result.SETTLED;
        var generation = content.generation();
        ContentBlockProfile profile = generation.plan().capability(instance.itemKey(), ContentBlockProfile.class).orElse(null);
        // An Item the plan no longer holds, or whose profile places something else, keeps its instance.
        if (profile == null || !ContentBlockShapes.standsOnSupport(profile.shape())) return Result.SETTLED;
        Block cell = world.getBlockAt(position.x(), position.y(), position.z());
        // Its chunk's reconciliation has not reached it yet: asked again once it has.
        if (blocks.reconciliation().queued(instance.instanceId())) return Result.LATER;
        // Not governed any more (conflicted or retired): never a removal that could drop anything.
        if (!blocks.intact(instance, profile)) return Result.SETTLED;
        if (ContentBlockShapes.supports(profile, cell.getRelative(BlockFace.DOWN))) return Result.SETTLED;
        if (!blocks.recordable(instance)) return Result.LATER;
        return remove(world, cell, instance, profile, generation) ? Result.REMOVED : Result.SETTLED;
    }

    private boolean remove(World world, Block cell, ContentBlockInstance instance, ContentBlockProfile profile,
                           ActiveContentRuntime.Generation generation) {
        List<ItemStack> drops;
        try {
            // Once, as a break without a tool samples it: the fallback, no Silk Touch, no Fortune.
            drops = profile.breaking().fallback().map(outcome -> breaks.sample(outcome, instance, false, 0)).orElse(List.of());
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block at " + instance.position() + " lost its support and could not prepare its"
                + " drops; it is removed without them", failure);
            drops = List.of();
        }
        if (!blocks.beginRemoval(instance)) return false;
        try {
            // With physics, as a native block losing its support: its neighbours update.
            cell.setType(Material.AIR, true);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block at " + instance.position() + " lost its support but could not be removed",
                failure);
        }
        if (ContentBlockShapes.holds(profile, instance.fingerprint(), cell.getBlockData())) {
            blocks.releaseRemoval(instance);
            return false;
        }
        blocks.commitRemoval(instance);
        breaks.dropWithoutBreaker(world, instance.position(), drops);
        for (BlockPosition part : ContentBlockDoorSlabShapes.cells(instance)) changed(world.getBlockAt(part.x(), part.y(), part.z()));
        // A committed removal nobody broke: one BREAK without a player, from its root.
        blocks.events().broken(instance, java.util.Optional.empty(), generation);
        return true;
    }

    private void putOff(BlockPosition position, int attempts) {
        if (attempts > MAX_ATTEMPTS) {
            logger.warning("A custom block at " + position + " lost its support, but its removal could not be checked or"
                + " recorded in " + MAX_ATTEMPTS + " attempts; it stays in place and guarded");
            return;
        }
        waiting.merge(position, attempts, Math::max);
        if (retry == null) retry = later(RETRY_TICKS, () -> {
            retry = null;
            if (closed) return;
            long window = budget.window();
            waiting.forEach((cell, tries) -> due.putIfAbsent(cell, new Due(tries, window)));
            waiting.clear();
            budget.wake();
        });
    }

    /** Stops checking: an unchecked support loss leaves its instance as it is, guarded, with its record. */
    void close() {
        closed = true;
        if (retry != null) retry.close();
        retry = null;
        due.clear();
        waiting.clear();
    }

    private Registration later(long ticks, Runnable task) {
        try {
            return main.later(ticks, task);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Custom block support work could not be scheduled on the server thread", rejected);
            return () -> {};
        }
    }
}
