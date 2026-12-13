package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.entity.Entity;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Loaded-chunk reconciliation of furniture records. Server thread only. Once a chunk's records and its entities are both in, each
 * record not usable yet is compared once with the world: its entities by exact UUID and tag, its blocking cells, and the chunk's
 * entities tagged with its id. What differs is derived here at every load and recorded nowhere on disk, so a rollback that puts
 * the world back resumes the instance. No other chunk is read or loaded (every cell and entity of an instance lies in its
 * anchor's chunk), nothing is spawned, rebuilt or deleted. Each instance compared is one unit of Content's shared
 * {@link ContentBlockBudget}, through its own lane.
 */
final class ContentFurnitureReconciliation {

    /** Why a committed instance does not match the world, most telling first. */
    enum Reason {
        MISSING_ENTITY("an owned entity is missing"),
        FOREIGN_ENTITY("an owned entity carries another instance's tag"),
        RECORD_DISAGREES("an owned entity stands outside the instance's chunk"),
        BLOCKING_CHANGED("a blocking cell no longer holds its barrier"),
        EXTRA_ENTITY("an entity the record does not list carries the instance's tag");

        final String label;

        Reason(String label) { this.label = label; }
    }

    /** A conflicted instance: why, and what each differing part held when it was found. */
    record Conflict(UUID instanceId, BlockPosition anchor, String itemKey, Reason reason, Map<String, String> observed) {
        Conflict { observed = Collections.unmodifiableMap(new LinkedHashMap<>(observed)); }

        ContentBlockInstance.Chunk chunk() { return ContentBlockInstance.Chunk.of(anchor); }
    }

    record TickReport(int tick, int instances, long elapsedNanos) {}

    /** {@code window}: a journal result's work runs at once ({@link Long#MIN_VALUE}); an event's from a later tick. */
    private record Pending(UUID instanceId, ContentBlockInstance.Chunk chunk, long window) {}

    private final ContentFurnitureRuntime furniture;
    private final FileContentFurnitureJournal journal;
    private final ContentBlockBudget budget;
    private final Logger logger;
    private final LinkedHashMap<UUID, Pending> queue = new LinkedHashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> remaining = new HashMap<>();
    private final Map<UUID, Conflict> conflicts = new LinkedHashMap<>();
    /** Per chunk being compared, the entities in it carrying a furniture tag, by the tag. Read once per pass. */
    private final Map<ContentBlockInstance.Chunk, Map<String, List<Entity>>> tagged = new HashMap<>();
    /** Found since the last run of units ended: one warning per chunk and run. */
    private final Map<ContentBlockInstance.Chunk, List<Conflict>> found = new LinkedHashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> interruptedFound = new LinkedHashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> untracked = new LinkedHashMap<>();
    /** Interrupted records whose evidence this process already queued; the journal never replaces a first observation. */
    private final java.util.Set<UUID> evidenced = new java.util.HashSet<>();
    private boolean closed;
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.FURNITURE_RECONCILIATION) {
        @Override boolean ready(long due) { return !closed && !queue.isEmpty() && queue.values().iterator().next().window() < due; }

        @Override boolean pending() { return !closed && !queue.isEmpty(); }

        @Override int run(long due) {
            visit();
            return 1;
        }

        @Override void settle() { warn(); }
    };

    ContentFurnitureReconciliation(ContentFurnitureRuntime furniture, FileContentFurnitureJournal journal, ContentBlockBudget budget,
                                   Logger logger) {
        this.furniture = Objects.requireNonNull(furniture, "furniture");
        this.journal = Objects.requireNonNull(journal, "journal");
        this.budget = Objects.requireNonNull(budget, "budget");
        this.logger = Objects.requireNonNull(logger, "logger");
        budget.add(lane);
    }

    /** A chunk's records and entities are both in: every record of it not usable yet is compared, at once after a journal
     * result as the budget allows, or from the next tick after an event. */
    void read(ContentBlockInstance.Chunk chunk, Collection<ContentFurnitureInstance> records, boolean fromEvent) {
        if (closed) return;
        long window = fromEvent ? budget.window() : Long.MIN_VALUE;
        tagged.remove(chunk);
        for (ContentFurnitureInstance record : records) {
            if (furniture.usable(record.instanceId())) continue;
            if (queue.putIfAbsent(record.instanceId(), new Pending(record.instanceId(), chunk, window)) == null)
                remaining.merge(chunk, 1, Integer::sum);
        }
        if (fromEvent) budget.wake();
        else budget.offer(lane);
    }

    /** A refused change stood on one of its cells: compared again from the next tick. */
    void recheck(ContentFurnitureInstance record) {
        if (closed) return;
        if (queue.putIfAbsent(record.instanceId(), new Pending(record.instanceId(), record.chunk(), budget.window())) == null)
            remaining.merge(record.chunk(), 1, Integer::sum);
        budget.wake();
    }

    /** The world no longer matches a usable instance, read live when a removal asks: conflicted from now on. */
    Conflict live(World world, ContentFurnitureInstance record) {
        Conflict conflict = compare(world, record, null);
        if (conflict == null) return null;
        conflicts.put(record.instanceId(), conflict);
        logger.warning("The furniture at " + conflict.anchor() + " (" + conflict.itemKey() + ") no longer matches the world: "
            + conflict.reason().label + ", found " + conflict.observed() + ". It is conflicted: never respawned or rebuilt, and this"
            + " removal closes what is left with no drop");
        return conflict;
    }

    /** Its entities unloaded or its chunk left memory: what was derived about it goes; its next load compares it again. */
    void dropped(ContentBlockInstance.Chunk chunk) {
        queue.values().removeIf(pending -> pending.chunk().equals(chunk));
        remaining.remove(chunk);
        conflicts.values().removeIf(conflict -> conflict.chunk().equals(chunk));
        tagged.remove(chunk);
    }

    /** Its record closed. */
    void forget(UUID instanceId) {
        Pending pending = queue.remove(instanceId);
        if (pending != null) remaining.computeIfPresent(pending.chunk(), (chunk, count) -> count == 1 ? null : count - 1);
        conflicts.remove(instanceId);
    }

    boolean conflicted(UUID instanceId) { return conflicts.containsKey(instanceId); }

    Optional<Conflict> conflict(UUID instanceId) { return Optional.ofNullable(conflicts.get(instanceId)); }

    List<Conflict> conflicts() { return List.copyOf(conflicts.values()); }

    int conflictCount() { return conflicts.size(); }

    int reconciling() { return queue.size(); }

    List<TickReport> reports() {
        List<TickReport> all = new ArrayList<>();
        for (ContentBlockBudget.TickReport tick : budget.reports()) {
            ContentBlockBudget.Usage usage = tick.lane(ContentBlockBudget.Kind.FURNITURE_RECONCILIATION);
            if (usage.units() > 0) all.add(new TickReport(tick.tick(), usage.units(), usage.nanos()));
        }
        return List.copyOf(all);
    }

    void close() {
        closed = true;
        queue.clear();
        remaining.clear();
        tagged.clear();
        found.clear();
        interruptedFound.clear();
        untracked.clear();
    }

    private void visit() {
        if (queue.isEmpty()) return;
        Pending pending = queue.values().iterator().next();
        queue.remove(pending.instanceId());
        ContentBlockInstance.Chunk chunk = pending.chunk();
        try {
            ContentFurnitureInstance record = furniture.cached(pending.instanceId());
            World world = Bukkit.getWorld(chunk.worldId());
            // Its chunk or its entities unloaded meanwhile: compared again when they load.
            if (record == null || !record.chunk().equals(chunk) || world == null || !furniture.entitiesIn(chunk)) return;
            Map<String, List<Entity>> tags = tagged.computeIfAbsent(chunk, ignored -> index(world, chunk));
            if (record.status() != ContentFurnitureInstance.Status.COMMITTED) {
                quarantine(world, record, tags);
                return;
            }
            Conflict conflict = compare(world, record, tags);
            if (conflict == null) {
                conflicts.remove(record.instanceId());
                furniture.resumed(record);
                return;
            }
            conflicts.put(record.instanceId(), conflict);
            found.computeIfAbsent(chunk, ignored -> new ArrayList<>()).add(conflict);
            furniture.conflicted(record);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "Furniture in chunk " + chunk + " could not be compared with the world; it stays guarded and"
                + " inert until its chunk loads again", failure);
        } finally {
            if (remaining.computeIfPresent(chunk, (key, count) -> count == 1 ? null : count - 1) == null) tagged.remove(chunk);
        }
    }

    /** The one check: every owned entity there with its tag and in its chunk, every blocking cell its barrier, no other entity
     * carrying its tag ({@code tags} null: not checked). Null when all hold. Reads only the instance's loaded chunk. */
    Conflict compare(World world, ContentFurnitureInstance record, Map<String, List<Entity>> tags) {
        Map<String, String> observed = new LinkedHashMap<>();
        Reason reason = null;
        String id = record.instanceId().toString();
        for (int index = 0; index < record.entities().size(); index++) {
            UUID entityId = record.entities().get(index);
            String part = (index == 0 ? "display " : "hitbox ") + entityId;
            Entity entity = world.getEntity(entityId);
            if (entity == null || !entity.isValid()) {
                observed.put(part, "missing");
                reason = worst(reason, Reason.MISSING_ENTITY);
                continue;
            }
            String tag = ContentFurnitureRuntime.tagOf(entity);
            if (!id.equals(tag)) {
                observed.put(part, describe(entity, tag));
                reason = worst(reason, Reason.FOREIGN_ENTITY);
            } else if (!ContentBlockInstance.Chunk.of(position(entity)).equals(record.chunk())) {
                observed.put(part, describe(entity, tag));
                reason = worst(reason, Reason.RECORD_DISAGREES);
            }
        }
        for (BlockPosition cell : record.blocking()) {
            Block block = ContentFurnitureRuntime.block(world, cell);
            if (block.getType() == ContentFurnitureRuntime.BLOCKING) continue;
            observed.put("cell " + cell.x() + " " + cell.y() + " " + cell.z(), block.getBlockData().getAsString());
            reason = worst(reason, Reason.BLOCKING_CHANGED);
        }
        if (tags != null) {
            for (Entity extra : tags.getOrDefault(id, List.of())) {
                if (record.entities().contains(extra.getUniqueId())) continue;
                observed.put("extra " + extra.getUniqueId(), describe(extra, id));
                reason = worst(reason, Reason.EXTRA_ENTITY);
            }
        }
        return reason == null ? null : new Conflict(record.instanceId(), record.anchor(), record.itemKey(), reason, observed);
    }

    /** An interrupted record: kept and guarded; what its cells, its listed entities and the entities carrying its tag were is
     * written once as evidence. Nothing is adopted, removed or replayed. */
    private void quarantine(World world, ContentFurnitureInstance record, Map<String, List<Entity>> tags) {
        Map<String, String> observed = new LinkedHashMap<>();
        for (BlockPosition cell : record.cells()) {
            observed.put("cell " + cell.x() + " " + cell.y() + " " + cell.z(),
                ContentFurnitureRuntime.block(world, cell).getBlockData().getAsString());
        }
        for (UUID entityId : record.entities()) {
            Entity entity = world.getEntity(entityId);
            observed.put("entity " + entityId, entity == null || !entity.isValid() ? "missing"
                : describe(entity, ContentFurnitureRuntime.tagOf(entity)));
        }
        String id = record.instanceId().toString();
        for (Entity entity : tags.getOrDefault(id, List.of())) {
            if (!record.entities().contains(entity.getUniqueId())) observed.put("tagged " + entity.getUniqueId(), describe(entity, id));
        }
        long entities = observed.keySet().stream().filter(key -> !key.startsWith("cell ")).filter(key -> !"missing".equals(observed.get(key)))
            .count();
        long barriers = record.blocking().stream().filter(cell -> ContentFurnitureRuntime.block(world, cell).getType()
            == ContentFurnitureRuntime.BLOCKING).count();
        furniture.observed(record, entities + " entit(ies) and " + barriers + " of " + record.blocking().size() + " barrier(s)");
        if (evidenced.add(record.instanceId())) journal.evidence(record.chunk(), record, observed);
        interruptedFound.merge(record.chunk(), 1, Integer::sum);
    }

    /** The chunk's entities carrying a furniture tag, by the tag; a tag no record in memory names is counted, never touched. */
    private Map<String, List<Entity>> index(World world, ContentBlockInstance.Chunk chunk) {
        Map<String, List<Entity>> index = new HashMap<>();
        int unknown = 0;
        for (Entity entity : world.getChunkAt(chunk.x(), chunk.z()).getEntities()) {
            String tag = ContentFurnitureRuntime.tagOf(entity);
            if (tag == null) continue;
            index.computeIfAbsent(tag, ignored -> new ArrayList<>()).add(entity);
            if (!furniture.knows(tag)) unknown++;
        }
        if (unknown > 0) untracked.merge(chunk, unknown, Integer::sum);
        return index;
    }

    private void warn() {
        found.forEach((chunk, conflicted) -> {
            Conflict first = conflicted.get(0);
            logger.warning(conflicted.size() + " furniture instance(s) in chunk " + chunk + " no longer match the world and are"
                + " conflicted: inert, never respawned or rebuilt, nothing dropped. The first: " + first.itemKey() + " at "
                + first.anchor() + ", " + first.reason().label + ", found " + first.observed() + ". A player's removal of what is"
                + " left closes its record.");
        });
        interruptedFound.forEach((chunk, count) -> logger.warning(count + " furniture operation(s) in chunk " + chunk + " were"
            + " interrupted before they committed; quarantined with what the world held (furniture/quarantine), never replayed"));
        untracked.forEach((chunk, count) -> logger.warning(count + " entit(ies) in chunk " + chunk + " carry a furniture tag that"
            + " no record in memory names; left untouched"));
        found.clear();
        interruptedFound.clear();
        untracked.clear();
    }

    private static Reason worst(Reason current, Reason candidate) {
        return current == null || candidate.ordinal() < current.ordinal() ? candidate : current;
    }

    private static BlockPosition position(Entity entity) {
        var at = entity.getLocation();
        return new BlockPosition(entity.getWorld().getUID(), at.getBlockX(), at.getBlockY(), at.getBlockZ());
    }

    private static String describe(Entity entity, String tag) {
        var at = entity.getLocation();
        return entity.getType().name().toLowerCase(Locale.ROOT) + " at " + at.getBlockX() + " " + at.getBlockY() + " "
            + at.getBlockZ() + (tag == null ? ", untagged" : ", tagged " + tag);
    }
}
