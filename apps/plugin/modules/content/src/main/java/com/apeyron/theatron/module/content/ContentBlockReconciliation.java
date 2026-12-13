package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.data.BlockData;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.IntSupplier;
import java.util.function.LongSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Chunk-load reconciliation of custom block records. Server thread only. When a chunk's records are read, each instance is
 * compared once with the world through the one governing check ({@link ContentBlockStates#places} and
 * {@link ContentBlockShapes#holds} under its active profile); no other chunk is read or loaded, since an instance's cells, support
 * and light all lie in its root's chunk. Until its turn an instance is guarded and inert. It then resumes, is conflicted
 * (diagnostics only: no custom behaviour, no drops, never rebuilt; a player's break of, or placement into, a cell closes its
 * records), is quarantined (an interrupted operation: evidence, never replayed), retires (the decided plan no longer places it)
 * or waits for a plan. A change no event reported later is read live ({@link #unreported}). Each instance compared is one unit of
 * Content's shared {@link ContentBlockBudget}: World's job queue is per player and behind a module contract, while reconciliation
 * has no player and changes no block.
 */
final class ContentBlockReconciliation {

    /** Why an instance is conflicted. */
    enum Reason {
        MISSING("missing"), REPLACED("replaced"), SUPPORT_MISSING("support missing"), RECORDS_DISAGREE("records disagree"),
        UNREPORTED("replaced without an event");

        final String label;

        Reason(String label) { this.label = label; }
    }

    /** A conflicted instance: its cells, why, and the native state each cell (and a missing support) held when it was found. */
    record Conflict(UUID instanceId, BlockPosition root, String itemKey, Reason reason, List<BlockPosition> cells,
                    Map<BlockPosition, String> observed) {
        Conflict {
            cells = List.copyOf(cells);
            observed = Collections.unmodifiableMap(new LinkedHashMap<>(observed));
        }

        ContentBlockInstance.Chunk chunk() { return ContentBlockInstance.Chunk.of(root); }
    }

    /** A retired instance: derived, never recorded; every publication and every load of its chunk compares it again. */
    record Retirement(UUID instanceId, BlockPosition root, String itemKey, String reason, List<BlockPosition> cells) {
        Retirement { cells = List.copyOf(cells); }

        ContentBlockInstance.Chunk chunk() { return ContentBlockInstance.Chunk.of(root); }
    }

    record TickReport(int tick, int instances, long elapsedNanos) {}

    private record Pending(UUID instanceId, ContentBlockInstance.Chunk chunk, List<BlockPosition> cells) {}

    /** A player's break of, or placement into, a conflicted cell: what it held before, and whether it recorded the conflict. */
    private record Acted(UUID instanceId, String before, boolean recordedNow) {}

    private final ContentBlockRuntime blocks;
    private final ActiveContentRuntime content;
    private final MainThread main;
    private final Logger logger;
    /** Instances to compare, oldest first. */
    private final LinkedHashMap<UUID, Pending> queue = new LinkedHashMap<>();
    /** Every loaded instance not reconciled yet: queued, or waiting for a plan whose profile places it. */
    private final Map<UUID, Pending> awaiting = new HashMap<>();
    private final Map<UUID, Conflict> conflicts = new LinkedHashMap<>();
    /** Retired instances, each still in {@link #awaiting} (inert) until compared again. */
    private final Map<UUID, Retirement> retired = new LinkedHashMap<>();
    private final Map<BlockPosition, Acted> acted = new LinkedHashMap<>();
    private final ContentBlockBudget budget;
    /** Conflicts and retirements found since the last run of units ended: one warning per chunk and run. */
    private final Map<ContentBlockInstance.Chunk, List<Conflict>> found = new LinkedHashMap<>();
    private final Map<ContentBlockInstance.Chunk, List<Retirement>> retiring = new LinkedHashMap<>();
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.RECONCILIATION) {
        @Override boolean ready(long window) { return !closed && !queue.isEmpty(); }

        @Override boolean pending() { return !closed && !queue.isEmpty(); }

        @Override int run(long window) {
            visit();
            return 1;
        }

        @Override void settle() { warn(); }
    };
    private Registration actedCheck;
    private boolean closed;

    ContentBlockReconciliation(ContentBlockRuntime blocks, ActiveContentRuntime content, MainThread main, Logger logger) {
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.content = Objects.requireNonNull(content, "content");
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
    }

    /** A chunk's records were read: every instance among them is compared with the world, this tick as the budget allows. */
    void read(ContentBlockInstance.Chunk chunk, List<ContentBlockInstance> records) {
        if (closed) return;
        Map<UUID, List<BlockPosition>> instances = new LinkedHashMap<>();
        records.stream().sorted(Comparator.comparingInt(record -> record.position().y()))
            .forEach(record -> instances.computeIfAbsent(record.instanceId(), ignored -> new ArrayList<>()).add(record.position()));
        instances.forEach((id, cells) -> {
            Pending pending = new Pending(id, chunk, List.copyOf(cells));
            awaiting.put(id, pending);
            queue.put(id, pending);
        });
        budget.offer(lane);
    }

    /** A publication landed, or a compensation restored the last-good plan: every instance no plan placed so far, and every
     * resumed one it no longer places, is compared again; one it still places stays governed as it is. */
    void afterPublication() {
        if (closed) return;
        retired.clear();
        for (Pending pending : awaiting.values()) queue.putIfAbsent(pending.instanceId(), pending);
        var plan = content.generation().plan();
        for (ContentBlockInstance record : blocks.cachedRecords()) {
            UUID id = record.instanceId();
            if (!record.position().equals(record.root()) || record.status() != ContentBlockInstance.Status.COMMITTED
                || awaiting.containsKey(id) || conflicts.containsKey(id)) continue;
            ContentBlockProfile profile = plan.capability(record.itemKey(), ContentBlockProfile.class).orElse(null);
            if (profile != null && ContentBlockStates.places(profile, record)) continue;
            Pending pending = new Pending(id, record.chunk(), ContentBlockDoorSlabShapes.cells(record));
            awaiting.put(id, pending);
            queue.put(id, pending);
        }
        budget.offer(lane);
    }

    /** Not reconciled yet (retired ones included), or conflicted: such an instance governs nothing. */
    boolean inert(UUID instanceId) { return awaiting.containsKey(instanceId) || conflicts.containsKey(instanceId); }

    /** Still queued for this chunk's reconciliation (not merely waiting for a plan). */
    boolean queued(UUID instanceId) { return queue.containsKey(instanceId); }

    boolean conflicted(UUID instanceId) { return conflicts.containsKey(instanceId); }

    /** Retired under the active plan only when a publication decided it; under any other plan it is only guarded. */
    boolean retired(UUID instanceId) { return retired.containsKey(instanceId) && blocks.decided(); }

    List<Retirement> retirements() { return blocks.decided() ? List.copyOf(retired.values()) : List.of(); }

    int retiredCount() { return blocks.decided() ? retired.size() : 0; }

    Optional<Conflict> conflict(UUID instanceId) { return Optional.ofNullable(conflicts.get(instanceId)); }

    List<Conflict> conflicts() { return List.copyOf(conflicts.values()); }

    int conflictCount() { return conflicts.size(); }

    int reconciling() { return queue.size(); }

    /** Instances waiting for a plan that places them (retired ones are counted apart while the plan that retired them is active). */
    int waiting() { return awaiting.size() - queue.size() - retiredCount(); }

    List<TickReport> reports() {
        List<TickReport> all = new ArrayList<>();
        for (ContentBlockBudget.TickReport tick : budget.reports()) {
            ContentBlockBudget.Usage usage = tick.lane(ContentBlockBudget.Kind.RECONCILIATION);
            if (usage.units() > 0) all.add(new TickReport(tick.tick(), usage.units(), usage.nanos()));
        }
        return List.copyOf(all);
    }

    /** The chunk left the cache: what was known of it goes; its next load compares its records again. */
    void evicted(ContentBlockInstance.Chunk chunk) {
        queue.values().removeIf(pending -> pending.chunk().equals(chunk));
        awaiting.values().removeIf(pending -> pending.chunk().equals(chunk));
        conflicts.values().removeIf(conflict -> conflict.chunk().equals(chunk));
        retired.values().removeIf(retirement -> retirement.chunk().equals(chunk));
        acted.keySet().removeIf(at -> ContentBlockInstance.Chunk.of(at).equals(chunk));
    }

    /** Conflicted now: found so at its chunk's load, or a cell no longer holds it outside any operation of Content's (read live,
     * recorded nowhere, so a cell that comes back is its instance again; recorded once a player's break or placement stands). */
    boolean unreported(ContentBlockInstance instance, ContentBlockProfile profile) {
        if (conflicts.containsKey(instance.instanceId())) return true;
        return mismatched(instance, profile) != null;
    }

    /** The world of {@code instance} when a cell of it no longer holds it as {@link #unreported} reads it; null otherwise. */
    private World mismatched(ContentBlockInstance instance, ContentBlockProfile profile) {
        if (closed || awaiting.containsKey(instance.instanceId())) return null;
        List<ContentBlockInstance> cells = blocks.cellsOf(instance);
        BlockPosition at = instance.position();
        World world = Bukkit.getWorld(at.worldId());
        if (cells == null || world == null || !world.isChunkLoaded(at.x() >> 4, at.z() >> 4)) return null;
        boolean differs = false;
        for (ContentBlockInstance cell : cells) {
            if (blocks.isCommitting(cell.position()) || !ContentBlockStates.places(profile, cell)) return null;
            differs |= !ContentBlockShapes.holds(profile, cell.fingerprint(), block(world, cell.position()).getBlockData());
        }
        return differs ? world : null;
    }

    /** {@code MONITOR}: a player's break of, or placement into, a conflicted or retired instance's cell stood. Next tick its records
     * close if the cell changed; if not (Paper refused after its event), a conflict recorded here is forgotten again. */
    void acted(Block cell, BlockData before) {
        if (closed) return;
        BlockPosition at = ContentBlockRuntime.position(cell);
        ContentBlockInstance record = blocks.at(at).orElse(null);
        if (record == null || record.status() != ContentBlockInstance.Status.COMMITTED) return;
        UUID id = record.instanceId();
        boolean recordedNow = false;
        if (!conflicts.containsKey(id) && !retired(id)) {
            ContentBlockProfile profile = content.generation().plan().capability(record.itemKey(), ContentBlockProfile.class).orElse(null);
            World world = profile == null ? null : mismatched(record, profile);
            if (world == null) return;
            ContentBlockInstance root = blocks.at(record.root()).filter(cellRecord -> cellRecord.instanceId().equals(id)).orElse(record);
            Conflict conflict = conflict(id, root, Reason.UNREPORTED, ContentBlockDoorSlabShapes.cells(root), world);
            logger.warning("The custom block at " + conflict.root() + " was " + Reason.UNREPORTED.label + " (found "
                + String.join(", ", conflict.observed().values()) + "); it is conflicted: never rebuilt, nothing dropped for it");
            recordedNow = true;
        }
        acted.putIfAbsent(at, new Acted(id, before.getAsString(), recordedNow));
        if (actedCheck == null) actedCheck = later(this::closeActed);
    }

    /** {@code MONITOR}: a change Content's policy refused stood anyway (a later plugin reopened it). Never fought: the instance is
     * left to the conflict path ({@link #unreported}); only this diagnostic is recorded. */
    void reopened(String change, List<BlockPosition> cells) {
        if (closed || cells.isEmpty()) return;
        logger.warning("A plugin after Content let " + change + " reach custom block cell(s) against their policy (" + cells.get(0)
            + (cells.size() > 1 ? " and " + (cells.size() - 1) + " more" : "") + "); Content leaves it standing: an instance it"
            + " changes is conflicted, never rebuilt, and drops nothing of its own");
    }

    private void closeActed() {
        actedCheck = null;
        if (closed) return;
        List<Map.Entry<BlockPosition, Acted>> due = List.copyOf(acted.entrySet());
        acted.clear();
        for (var entry : due) {
            BlockPosition at = entry.getKey();
            UUID id = entry.getValue().instanceId();
            Conflict conflict = conflicts.get(id);
            // A retired instance ends the same way while the plan that retired it is active.
            Retirement retirement = conflict == null && retired(id) ? retired.get(id) : null;
            World world = Bukkit.getWorld(at.worldId());
            if (conflict == null && retirement == null || world == null || !world.isChunkLoaded(at.x() >> 4, at.z() >> 4)) continue;
            // Paper refused after its event, or nothing was placed: the cell, and the conflict or retirement, are as they were.
            if (block(world, at).getBlockData().getAsString().equals(entry.getValue().before())) {
                if (entry.getValue().recordedNow()) conflicts.remove(id);
                continue;
            }
            String what = conflict != null ? "conflicted" : "retired";
            BlockPosition root = conflict != null ? conflict.root() : retirement.root();
            if (conflict != null ? blocks.closeRecords(conflict.chunk(), id, conflict.cells())
                : blocks.closeRecords(retirement.chunk(), id, retirement.cells())) {
                if (conflict != null) {
                    conflicts.remove(id);
                } else {
                    retired.remove(id);
                    awaiting.remove(id);
                    queue.remove(id);
                }
                logger.info("The " + what + " custom block at " + root + " was broken or replaced as its native block; its record"
                    + " is closed");
            } else {
                logger.warning("The " + what + " custom block at " + root + " changed, but its journal cannot record the closing"
                    + " now; it stays " + what + " until its chunk is compared again");
            }
        }
    }

    /** Stops: nothing queued is compared, nothing acted on closes; the next start compares every record again. */
    void close() {
        closed = true;
        if (actedCheck != null) actedCheck.close();
        actedCheck = null;
        queue.clear();
        acted.clear();
        found.clear();
        retiring.clear();
    }

    private void visit() {
        if (queue.isEmpty()) return;
        Pending pending = queue.values().iterator().next();
        queue.remove(pending.instanceId());
        try {
            Conflict conflict = reconcile(pending);
            if (conflict != null) found.computeIfAbsent(pending.chunk(), ignored -> new ArrayList<>()).add(conflict);
            Retirement retirement = retired.get(pending.instanceId());
            if (retirement != null) retiring.computeIfAbsent(pending.chunk(), ignored -> new ArrayList<>()).add(retirement);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A custom block at " + pending.cells().get(0) + " could not be compared with the world; it"
                + " stays guarded and inert until its chunk loads again", failure);
        }
    }

    private void warn() {
        found.forEach((chunk, conflicted) -> {
            Conflict first = conflicted.get(0);
            logger.warning(conflicted.size() + " custom block(s) in chunk " + chunk + " no longer match the world and are"
                + " conflicted: inert, never rebuilt, nothing dropped. The first: " + first.root() + " " + first.reason().label
                + ", found " + String.join(", ", first.observed().values()) + ". Breaking one, or placing a block into it, closes"
                + " its record.");
        });
        retiring.forEach((chunk, retirements) -> {
            Retirement first = retirements.get(0);
            logger.warning(retirements.size() + " custom block(s) in chunk " + chunk + " are retired: the published plan no longer"
                + " places them. They stay as placed and guarded, with no custom behaviour and no custom drops; breaking one, or"
                + " placing a block into it, works as for its native block and closes its record. The first: " + first.root() + " ("
                + first.itemKey() + "), " + first.reason() + ".");
        });
        found.clear();
        retiring.clear();
    }

    /** One instance: resumed, conflicted (returned), quarantined, or left waiting for a plan. */
    private Conflict reconcile(Pending pending) {
        UUID id = pending.instanceId();
        retired.remove(id);
        World world = Bukkit.getWorld(pending.chunk().worldId());
        // Its chunk unloaded meanwhile: its records leave with it and are compared again when it loads.
        if (world == null || !world.isChunkLoaded(pending.chunk().x(), pending.chunk().z())) return null;
        List<ContentBlockInstance> records = new ArrayList<>();
        for (BlockPosition cell : pending.cells()) blocks.at(cell).filter(record -> record.instanceId().equals(id)).ifPresent(records::add);
        if (records.isEmpty()) {
            awaiting.remove(id);
            return null;
        }
        if (records.stream().anyMatch(record -> record.status() != ContentBlockInstance.Status.COMMITTED)) {
            // Interrupted between its record and the world: evidence, never replayed.
            awaiting.remove(id);
            Set<BlockPosition> seen = new LinkedHashSet<>();
            for (ContentBlockInstance record : records) {
                seen.add(record.position());
                seen.addAll(record.light().cells());
            }
            blocks.quarantine(records, observe(world, seen));
            return null;
        }
        records = releaseLight(world, records);
        ContentBlockInstance first = records.get(0);
        var plan = content.generation().plan();
        ContentBlockProfile profile = plan.capability(first.itemKey(), ContentBlockProfile.class).orElse(null);
        // No active profile: under a decided plan the instance retires, otherwise it waits; a publication asks again.
        if (profile == null) {
            retire(id, first, pending.cells(), plan.items().containsKey(first.itemKey())
                ? "its Item no longer carries a block profile" : "its Item is no longer in the active plan");
            return null;
        }
        ContentBlockInstance root = blocks.at(first.root()).filter(record -> record.instanceId().equals(id)).orElse(null);
        List<ContentBlockInstance> cells = root == null ? null : blocks.cellsOf(root);
        if (cells == null || cells.size() != records.size()) {
            Set<BlockPosition> all = new LinkedHashSet<>(root == null ? List.of() : ContentBlockDoorSlabShapes.cells(root));
            all.addAll(pending.cells());
            return conflict(id, root == null ? first : root, Reason.RECORDS_DISAGREE, List.copyOf(all), world);
        }
        // An incompatible revision: the active profile no longer places the recorded native block. Retired, not conflicted.
        for (ContentBlockInstance cell : cells) {
            if (ContentBlockStates.places(profile, cell)) continue;
            retire(id, root, ContentBlockDoorSlabShapes.cells(root), "its Item's active profile (revision "
                + abbreviated(profile.revision()) + ") no longer places it (placed under revision "
                + abbreviated(cell.profileRevision()) + " as " + cell.fingerprint()
                + cell.state().map(state -> ", state " + state).orElse("") + ")");
            return null;
        }
        List<BlockPosition> positions = ContentBlockDoorSlabShapes.cells(root);
        for (ContentBlockInstance cell : cells) {
            BlockData observed = block(world, cell.position()).getBlockData();
            if (!ContentBlockShapes.holds(profile, cell.fingerprint(), observed))
                return conflict(id, root, observed.getMaterial().isAir() ? Reason.MISSING : Reason.REPLACED, positions, world);
        }
        if (ContentBlockShapes.standsOnSupport(profile.shape()) && unsupported(world, root, profile))
            return conflict(id, root, Reason.SUPPORT_MISSING, positions, world);
        awaiting.remove(id);
        return null;
    }

    /** Whether its support is gone without an event: a reported change is support loss's to decide, with its drops. */
    private boolean unsupported(World world, ContentBlockInstance root, ContentBlockProfile profile) {
        BlockPosition at = root.position();
        if (blocks.support().queuedFor(at) || at.y() <= world.getMinHeight()) return false;
        return !ContentBlockShapes.supports(profile, world.getBlockAt(at.x(), at.y() - 1, at.z()));
    }

    /** Retired under a decided plan; under any other it keeps waiting. Inert either way. */
    private void retire(UUID id, ContentBlockInstance named, List<BlockPosition> cells, String reason) {
        if (blocks.decided()) retired.put(id, new Retirement(id, named.root(), named.itemKey(), reason, cells));
    }

    private static String abbreviated(String revision) {
        return revision.length() > 12 ? revision.substring(0, 12) : revision;
    }

    /** Every light cell a record lists that no longer holds light is released from the record (never recreated, never touched). */
    private List<ContentBlockInstance> releaseLight(World world, List<ContentBlockInstance> records) {
        List<ContentBlockInstance> result = new ArrayList<>(records);
        for (int index = 0; index < records.size(); index++) {
            ContentBlockInstance record = records.get(index);
            if (record.light().isEmpty()) continue;
            List<BlockPosition> kept = record.light().cells().stream().filter(at -> ContentBlockLights.ours(block(world, at))).toList();
            if (kept.size() == record.light().cells().size()) continue;
            ContentBlockInstance released = record.withLight(ContentBlockInstance.Light.of(record.light().level(), kept));
            if (blocks.replace(record, released)) result.set(index, released);
        }
        return result;
    }

    private Conflict conflict(UUID id, ContentBlockInstance named, Reason reason, List<BlockPosition> cells, World world) {
        List<BlockPosition> seen = new ArrayList<>(cells);
        BlockPosition root = named.root();
        if (reason == Reason.SUPPORT_MISSING) seen.add(new BlockPosition(root.worldId(), root.x(), root.y() - 1, root.z()));
        Conflict conflict = new Conflict(id, root, named.itemKey(), reason, cells, observe(world, seen));
        awaiting.remove(id);
        conflicts.put(id, conflict);
        return conflict;
    }

    private static Map<BlockPosition, String> observe(World world, java.util.Collection<BlockPosition> positions) {
        Map<BlockPosition, String> observed = new LinkedHashMap<>();
        for (BlockPosition at : positions) {
            if (world.isChunkLoaded(at.x() >> 4, at.z() >> 4)) observed.put(at, block(world, at).getBlockData().getAsString());
        }
        return observed;
    }

    private static Block block(World world, BlockPosition at) {
        return world.getBlockAt(at.x(), at.y(), at.z());
    }

    private Registration later(Runnable task) {
        try {
            return main.later(1, task);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Custom block reconciliation could not be scheduled on the server thread", rejected);
            return () -> {};
        }
    }
}
