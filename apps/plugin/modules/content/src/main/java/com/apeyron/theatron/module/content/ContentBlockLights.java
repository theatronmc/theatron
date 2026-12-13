package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Levelled;
import org.bukkit.block.data.Waterlogged;
import org.bukkit.entity.Player;
import org.bukkit.event.entity.EntityChangeBlockEvent;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The auxiliary light of custom blocks: owned {@code minecraft:light} cells around an instance whose profile or state gives light
 * and whose backing does not light itself. Server thread only. Only air face neighbours in the instance's own chunk that nothing
 * owns or reserves, each asked of protection as the player ({@code EntityChangeBlockEvent}); at most six. A light cell is never an
 * instance cell. A listed cell is Content's while it holds {@code minecraft:light}: one that holds anything else was filled by
 * someone and is released, never overwritten, and nothing else is ever touched (the reference clears all six neighbours). Light
 * goes with the instance's removal and, under a decided plan only, with retirement, one instance at a time from the shared budget.
 */
final class ContentBlockLights {
    private static final List<BlockFace> FACES = List.of(BlockFace.NORTH, BlockFace.EAST, BlockFace.SOUTH, BlockFace.WEST,
        BlockFace.UP, BlockFace.DOWN);

    private final ContentBlockRuntime blocks;
    private final ActiveContentRuntime content;
    private final MainThread main;
    private final Logger logger;
    private final ContentBlockBudget budget;
    /** Listed cells a placement took, checked on the next tick. */
    private final Set<BlockPosition> filled = new LinkedHashSet<>();
    /** The budget window retirement was asked for in, or -1: every cached record is looked at once it is due. */
    private long requested = -1;
    /** Records found by the last look whose light is still to retire, oldest first. */
    private final ArrayDeque<ContentBlockInstance> retiring = new ArrayDeque<>();
    /** Retirement's lane: one unit looks at every cached record, then one per instance clears its cells (weight: its cells). */
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.LIGHTS) {
        @Override boolean ready(long window) {
            if (closed) return false;
            // Only a plan a landed publication decided retires anything: asked again after the next one.
            if (!blocks.decided()) {
                requested = -1;
                retiring.clear();
                return false;
            }
            return lookDue(window) || !retiring.isEmpty();
        }

        @Override boolean pending() { return !closed && (requested >= 0 || !retiring.isEmpty()); }

        @Override int weight(long window) {
            return lookDue(window) ? 0 : Math.max(1, retiring.peek().light().cells().size());
        }

        @Override int run(long window) {
            if (lookDue(window)) {
                look();
                return 0;
            }
            return retire(retiring.poll());
        }
    };
    private Registration fillCheck;
    private boolean closed;

    ContentBlockLights(ContentBlockRuntime blocks, ActiveContentRuntime content, MainThread main, Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.content = Objects.requireNonNull(content, "content");
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
    }

    /** The cells a light could take: free air face neighbours in the root's chunk, in a fixed order, at most six. */
    List<BlockPosition> candidates(List<Block> instance) {
        Block root = instance.get(0);
        World world = root.getWorld();
        ContentBlockInstance.Chunk chunk = ContentBlockInstance.Chunk.of(ContentBlockRuntime.position(root));
        Set<BlockPosition> own = new LinkedHashSet<>();
        for (Block part : instance) own.add(ContentBlockRuntime.position(part));
        List<BlockPosition> cells = new ArrayList<>();
        for (Block part : instance) {
            for (BlockFace face : FACES) {
                if (cells.size() >= ContentBlockInstance.Light.MAX_CELLS) return cells;
                int y = part.getY() + face.getModY();
                if (y < world.getMinHeight() || y >= world.getMaxHeight()) continue;
                Block cell = part.getRelative(face);
                BlockPosition at = ContentBlockRuntime.position(cell);
                if (!own.contains(at) && !cells.contains(at) && ContentBlockInstance.Chunk.of(at).equals(chunk) && free(cell)) cells.add(at);
            }
        }
        return cells;
    }

    /** Brings the light around {@code block} to {@code level}: listed cells still Content's are re-levelled or cleared, others
     * released; then each free candidate is lit where protection allows it, as {@code player}. Returns the cells now Content's. */
    ContentBlockInstance.Light update(Player player, Block block, ContentBlockInstance.Light owned, int level, List<BlockPosition> candidates) {
        World world = block.getWorld();
        List<BlockPosition> lit = new ArrayList<>();
        for (BlockPosition at : owned.cells()) {
            Block cell = world.getBlockAt(at.x(), at.y(), at.z());
            if (!ours(cell)) continue;
            if (blocks.ownership(at) != ContentBlockRuntime.Ownership.NONE) {
                lit.add(at);
                continue;
            }
            if (level == 0) {
                unlight(cell);
            } else {
                relevel(cell, level);
                lit.add(at);
            }
        }
        if (level == 0) return ContentBlockInstance.Light.of(owned.level(), lit);
        for (BlockPosition at : candidates) {
            if (lit.size() >= ContentBlockInstance.Light.MAX_CELLS) break;
            if (lit.contains(at) || owned.cells().contains(at)) continue;
            Block cell = world.getBlockAt(at.x(), at.y(), at.z());
            if (!free(cell)) continue;
            BlockData light = lightData(level);
            EntityChangeBlockEvent ask = new EntityChangeBlockEvent(player, cell, light);
            Bukkit.getPluginManager().callEvent(ask);
            // Protection refused this cell, or a listener filled it meanwhile: the block simply gives less light.
            if (ask.isCancelled() || !free(cell)) continue;
            cell.setBlockData(light, true);
            lit.add(at);
        }
        return ContentBlockInstance.Light.of(level, lit);
    }

    /** Removes the light of every listed cell still Content's and unowned; returns how many changed. */
    int clear(ContentBlockInstance record) {
        World world = Bukkit.getWorld(record.position().worldId());
        if (world == null || !world.isChunkLoaded(record.position().x() >> 4, record.position().z() >> 4)) return 0;
        int changed = 0;
        for (BlockPosition at : record.light().cells()) {
            Block cell = world.getBlockAt(at.x(), at.y(), at.z());
            if (!ours(cell) || blocks.ownership(at) != ContentBlockRuntime.Ownership.NONE) continue;
            unlight(cell);
            changed++;
        }
        return changed;
    }

    /** A listed cell still holding Content's light: a placement takes it as it takes air, and the record releases it after. */
    boolean replaceable(Block cell) {
        return ours(cell) && listed(ContentBlockRuntime.position(cell));
    }

    /** Whether a record of the cell's chunk lists it as a light cell. A chunk without records answers at once. */
    private boolean listed(BlockPosition at) {
        for (ContentBlockInstance record : blocks.recordsIn(ContentBlockInstance.Chunk.of(at))) {
            if (record.light().cells().contains(at)) return true;
        }
        return false;
    }

    /** A placement took {@code cell}: a record listing it releases it next tick, once the placement stands. */
    void filled(Block cell) {
        BlockPosition at = ContentBlockRuntime.position(cell);
        if (closed || !listed(at)) return;
        filled.add(at);
        if (fillCheck == null) fillCheck = later(1, this::releaseFilled);
    }

    private void releaseFilled() {
        fillCheck = null;
        if (closed) return;
        List<BlockPosition> due = List.copyOf(filled);
        filled.clear();
        for (BlockPosition at : due) {
            World world = Bukkit.getWorld(at.worldId());
            if (world == null || !world.isChunkLoaded(at.x() >> 4, at.z() >> 4)) continue;
            if (ours(world.getBlockAt(at.x(), at.y(), at.z()))) continue;
            for (ContentBlockInstance record : blocks.recordsIn(ContentBlockInstance.Chunk.of(at))) {
                if (record.status() != ContentBlockInstance.Status.COMMITTED || !record.light().cells().contains(at)) continue;
                List<BlockPosition> kept = new ArrayList<>(record.light().cells());
                kept.remove(at);
                blocks.replace(record, record.withLight(ContentBlockInstance.Light.of(record.light().level(), kept)));
            }
        }
    }

    /** A publication landed: instances the new plan no longer governs lose their light on a later tick. */
    void afterPublication() {
        reconcileSoon();
    }

    /** A chunk's records were read: under a plan a publication decided, those it no longer governs lose their light. */
    void chunkRead() {
        if (blocks.decided()) reconcileSoon();
    }

    private void reconcileSoon() {
        if (closed) return;
        if (requested < 0) requested = budget.window();
        budget.wake();
    }

    private boolean lookDue(long window) { return requested >= 0 && requested < window; }

    /** Retirement's first unit: every cached instance with light the active plan no longer governs is queued. */
    private void look() {
        requested = -1;
        retiring.clear();
        for (ContentBlockInstance record : blocks.cachedRecords()) {
            if (record.status() == ContentBlockInstance.Status.COMMITTED && !record.light().isEmpty() && !governs(record)) retiring.add(record);
        }
    }

    /** One instance's light goes, read again now; returns how many cells changed. */
    private int retire(ContentBlockInstance queued) {
        if (queued == null) return 0;
        ContentBlockInstance record = blocks.at(queued.position()).orElse(null);
        if (record == null || !record.instanceId().equals(queued.instanceId()) || record.status() != ContentBlockInstance.Status.COMMITTED
            || record.light().isEmpty() || governs(record)) return 0;
        World world = Bukkit.getWorld(record.position().worldId());
        if (world == null || !world.isChunkLoaded(record.position().x() >> 4, record.position().z() >> 4)) return 0;
        int changed = clear(record);
        blocks.replace(record, record.withLight(ContentBlockInstance.Light.NONE));
        return changed;
    }

    private boolean governs(ContentBlockInstance record) {
        ContentBlockProfile profile = content.generation().plan().capability(record.itemKey(), ContentBlockProfile.class).orElse(null);
        return profile != null && ContentBlockStates.places(profile, record);
    }

    void close() {
        closed = true;
        if (fillCheck != null) fillCheck.close();
        fillCheck = null;
        filled.clear();
        requested = -1;
        retiring.clear();
    }

    private boolean free(Block cell) {
        Material type = cell.getType();
        BlockPosition at = ContentBlockRuntime.position(cell);
        return (type == Material.AIR || type == Material.CAVE_AIR)
            && blocks.ownership(at) == ContentBlockRuntime.Ownership.NONE && !blocks.othersOccupy(at);
    }

    /** Whether a listed cell still holds Content's light: a light block, at whatever level, waterlogged or not. */
    static boolean ours(Block cell) {
        return cell.getType() == Material.LIGHT;
    }

    /** A light block at {@code level}; a target whose light data has no level (MockBukkit 1.21.4) keeps its default. */
    static BlockData lightData(int level) {
        BlockData data = Material.LIGHT.createBlockData();
        if (data instanceof Levelled levelled) levelled.setLevel(level);
        return data;
    }

    private static void relevel(Block cell, int level) {
        BlockData data = cell.getBlockData().clone();
        if (!(data instanceof Levelled levelled) || levelled.getLevel() == level) return;
        levelled.setLevel(level);
        cell.setBlockData(data, true);
    }

    /** Content's light leaves; what else is in the cell (water someone poured into it) stays. */
    private static void unlight(Block cell) {
        boolean water = cell.getBlockData() instanceof Waterlogged waterlogged && waterlogged.isWaterlogged();
        cell.setBlockData((water ? Material.WATER : Material.AIR).createBlockData(), true);
    }

    private Registration later(long ticks, Runnable task) {
        try {
            return main.later(ticks, task);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Custom block light work could not be scheduled on the server thread", rejected);
            return () -> {};
        }
    }
}
