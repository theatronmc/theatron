package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.Boat;
import org.bukkit.entity.EnderCrystal;
import org.bukkit.entity.Entity;
import org.bukkit.entity.FallingBlock;
import org.bukkit.entity.Hanging;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Minecart;
import org.bukkit.entity.Player;
import org.bukkit.entity.TNTPrimed;
import org.bukkit.event.block.BlockMultiPlaceEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.util.BoundingBox;
import org.bukkit.util.Vector;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Content's custom block instances, module-scoped: instances, their journal and the owned-cell guard outlive every generation,
 * and a plan that no longer holds an Item leaves its placed instances owned and guarded. Server thread only; disk is the
 * journal's, and no journal result is handled inside the stack that asked for it (an instant write is handled a tick later),
 * so a commit never runs inside the event that queued it.
 *
 * <p>A right click reserves the target cells (pending in the journal); a later tick rechecks everything and commits through a
 * real {@code BlockPlaceEvent} carrying the server's {@code canBuild}. A cell is owned, loading or none ({@link #ownership}); a
 * loading cell is never vanilla, and a cell becomes none only once a snapshot without its record is durable. Before the journal
 * is listed, and in a chunk whose file could not be read, only cells whose material backs an active profile are guarded. A
 * door's halves are two records of one instance; a slab merge makes one record double. Every scheduled piece of work draws from
 * one {@link ContentBlockBudget}, and a chunk is snapshotted at most once a tick ({@link #persist}). The full contract is the
 * custom block sections of {@code specs/items/contracts.md}.
 */
final class ContentBlockRuntime {
    static final int MAX_CACHED_INSTANCES = 4_096;
    static final int MAX_PENDING_OPERATIONS = 256;
    /** First retry of an unsaved chunk, in ticks; each later retry waits twice as long, up to a minute. */
    static final long RETRY_TICKS = 20;
    static final long MAX_RETRY_TICKS = 1_200;

    enum Ownership { NONE, OWNED, LOADING }

    /** What a right click led to. Only {@code RESERVED} continues to a commit; {@code NOT_PLACEABLE} is not ours. */
    enum Placement {
        RESERVED, NOT_PLACEABLE, NATIVE_USE, GAME_MODE, FACE, SUPPORT, OCCUPIED, UNLOADED, HEIGHT, BORDER, ENTITY, CAPACITY,
        UNAVAILABLE
    }

    enum Resolution { COMMITTED, STALE, DENIED, FAILED }

    record Health(String state, int cached, int pending, int failing, int quarantined, int conflicted, int retired) {
        Health(String state, int cached, int pending, int failing, int quarantined) {
            this(state, cached, pending, failing, quarantined, 0, 0);
        }

        Health(String state, int cached, int pending, int failing, int quarantined, int conflicted) {
            this(state, cached, pending, failing, quarantined, conflicted, 0);
        }
    }

    record Report(Health health, int reconciling, int waiting, List<ContentBlockReconciliation.TickReport> ticks,
                  Map<String, String> conflicted, Map<String, String> quarantined, Map<String, String> interrupted,
                  Map<String, String> failing, Map<String, String> retired) {
        Report(Health health, int reconciling, int waiting, List<ContentBlockReconciliation.TickReport> ticks,
               Map<String, String> conflicted, Map<String, String> quarantined, Map<String, String> interrupted,
               Map<String, String> failing) {
            this(health, reconciling, waiting, ticks, conflicted, quarantined, interrupted, failing, Map.of());
        }
    }

    /** What a break of a cell is to Content: not ours, denied, breakable under a profile, or conflicted or retired (native). */
    record BreakCheck(Kind kind, ContentBlockInstance instance, ContentBlockProfile profile) {
        enum Kind { NONE, DENIED, BREAKABLE, CONFLICTED, RETIRED }

        static final BreakCheck NOT_OURS = new BreakCheck(Kind.NONE, null, null);
        static final BreakCheck DENY = new BreakCheck(Kind.DENIED, null, null);
    }

    private enum State { STARTING, READY, FAILED, CLOSED }

    private static final class Operation {
        final ContentBlockInstance instance;
        /** Every cell's pending record, root first, a column upward, each oriented at the click; the commit makes it again. */
        final List<ContentBlockInstance> cells;
        /** The committed single slab a merge turns double, restored if the merge never happens; null otherwise. */
        final ContentBlockInstance merging;
        final UUID playerId;
        final EquipmentSlot hand;
        final int slot;
        final ItemStack snapshot;
        final ActiveContentRuntime.Generation generation;
        final BlockPosition support;
        final BlockPosition against;
        final ContentBlockProfile profile;
        boolean settled;

        Operation(List<ContentBlockInstance> cells, ContentBlockInstance merging, UUID playerId,
                  EquipmentSlot hand, int slot, ItemStack snapshot, ActiveContentRuntime.Generation generation,
                  BlockPosition support, BlockPosition against, ContentBlockProfile profile) {
            this.cells = List.copyOf(cells); this.instance = this.cells.get(0);
            this.merging = merging; this.playerId = playerId; this.hand = hand; this.slot = slot; this.snapshot = snapshot;
            this.generation = generation; this.support = support; this.against = against; this.profile = profile;
        }
    }

    private final ActiveContentRuntime content;
    private final FileContentBlockJournal journal;
    private final MainThread main;
    private final Logger logger;
    private final Map<BlockPosition, ContentBlockInstance> records = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Set<BlockPosition>> byChunk = new HashMap<>();
    /** Chunks with a journal file. One not in {@link #cached} has records nobody has read yet. */
    private final Set<ContentBlockInstance.Chunk> indexed = new HashSet<>();
    private final Set<ContentBlockInstance.Chunk> cached = new HashSet<>();
    private final Set<ContentBlockInstance.Chunk> loading = new HashSet<>();
    /** Loaded chunks whose records did not fit the cache, with their count: loading until that many fit. */
    private final Map<ContentBlockInstance.Chunk, Integer> deferred = new LinkedHashMap<>();
    private final Map<ContentBlockInstance.Chunk, String> quarantined = new HashMap<>();
    /** Records found pending, removing or changing at their chunk's load: evidence, never replayed. */
    private final Map<BlockPosition, String> interrupted = new HashMap<>();
    private final Map<UUID, Operation> operations = new HashMap<>();
    private final Map<UUID, List<ContentBlockInstance>> removals = new HashMap<>();
    private final Map<UUID, List<ContentBlockInstance>> changes = new HashMap<>();
    /** Per chunk, the number of the last snapshot queued; a landed write makes every snapshot up to its number durable. */
    private final Map<ContentBlockInstance.Chunk, Long> queued = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> inFlight = new HashMap<>();
    /** Cells whose record left memory, with the number of the first snapshot without it: loading until that lands. */
    private final Map<ContentBlockInstance.Chunk, Map<BlockPosition, Long>> clearing = new HashMap<>();
    /** Chunks whose last write failed: their newest records exist only in memory. */
    private final Set<ContentBlockInstance.Chunk> unsaved = new HashSet<>();
    private final Map<ContentBlockInstance.Chunk, Registration> retries = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> retryAttempts = new HashMap<>();
    private final ContentBlockBreaks breaks;
    private final ContentBlockSupport support;
    private final ContentBlockEvents events;
    private final ContentBlockInteractions interactions;
    private final ContentBlockPhysics physics;
    private final ContentBlockLights lights;
    private final ContentBlockStateChanges stateChanges;
    private final ContentBlockReconciliation reconciliation;
    private State state = State.STARTING;
    private ActiveContentRuntime.Generation backingsOf;
    private Set<Material> activeBackings = Set.of();
    /** The plan the last landed publication (or a compensation) made active; only under it does an instance retire. */
    private ContentPlan decided;
    /** The cells whose own placement event is being raised (a door's two); the guard lets that one event through. */
    private Set<BlockPosition> committing = Set.of();
    private BiConsumer<ContentBlockInstance, Resolution> resolutions = (instance, resolution) -> {};

    private final ContentBlockBudget budget;
    private final ArrayDeque<Operation> committable = new ArrayDeque<>();
    private final ContentBlockBudget.Lane placements = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.PLACEMENTS) {
        @Override boolean ready(long window) { return !committable.isEmpty(); }

        @Override boolean pending() { return !committable.isEmpty(); }

        @Override int run(long window) {
            Operation operation = committable.poll();
            if (operation == null || state == State.CLOSED || operation.settled
                || operations.get(operation.instance.instanceId()) != operation) return 0;
            commit(operation);
            return 1;
        }
    };
    /** Chunks whose snapshot waits for the next tick (one was taken this tick), with the callback of every change it holds. */
    private final Map<ContentBlockInstance.Chunk, List<Consumer<Throwable>>> deferredWrites = new LinkedHashMap<>();
    private int batching;
    private final Map<ContentBlockInstance.Chunk, List<Consumer<Throwable>>> held = new LinkedHashMap<>();
    private final Set<ContentBlockInstance.Chunk> written = new HashSet<>();
    private long writtenIn = -1;
    private long snapshots;

    ContentBlockRuntime(ActiveContentRuntime content, FileContentBlockJournal journal, MainThread main, Logger logger) {
        this.content = Objects.requireNonNull(content, "content");
        this.journal = Objects.requireNonNull(journal, "journal");
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = new ContentBlockBudget(main, logger);
        budget.add(placements);
        budget.useBatches(this::batch);
        this.breaks = new ContentBlockBreaks(this, content, main, logger);
        this.support = new ContentBlockSupport(this, breaks, content, main, logger);
        this.events = new ContentBlockEvents(this, content, Bukkit::isPrimaryThread, logger);
        this.interactions = new ContentBlockInteractions(this, events, content, Bukkit::getCurrentTick);
        this.physics = new ContentBlockPhysics(this, breaks, logger);
        this.lights = new ContentBlockLights(this, content, main, logger);
        this.stateChanges = new ContentBlockStateChanges(this, lights, events, content, Bukkit::isPrimaryThread, logger);
        this.reconciliation = new ContentBlockReconciliation(this, content, main, logger);
    }

    ContentBlockReconciliation reconciliation() { return reconciliation; }

    ContentBlockBudget budget() { return budget; }

    ContentBlockPhysics physics() { return physics; }

    ActiveContentRuntime content() { return content; }

    ContentBlockBreaks breaks() { return breaks; }

    ContentBlockLights lights() { return lights; }

    ContentBlockStateChanges states() { return stateChanges; }

    ContentBlockEvents events() { return events; }

    ContentBlockInteractions interactions() { return interactions; }

    record Governed(ContentBlockInstance instance, ContentBlockProfile profile) {}

    /** The committed instance at this cell that its Item's active profile governs ({@link #intact}): what reads, clicks and the
     * native-use policy see. A door's upper half answers with its own record. Never loads a chunk. */
    Optional<Governed> governed(BlockPosition position) {
        if (state != State.READY || committing.contains(position)) return Optional.empty();
        ContentBlockInstance instance = records.get(position);
        if (instance == null || instance.status() != ContentBlockInstance.Status.COMMITTED) return Optional.empty();
        ContentBlockProfile profile = content.generation().plan().capability(instance.itemKey(), ContentBlockProfile.class).orElse(null);
        if (profile == null || !intact(instance, profile)) return Optional.empty();
        return Optional.of(new Governed(instance, profile));
    }

    Optional<Governed> governed(Block block) { return governed(position(block)); }

    boolean current(ContentBlockInstance instance) { return records.get(instance.position()) == instance; }

    ContentBlockSupport support() { return support; }

    boolean recordable(ContentBlockInstance instance) {
        return state == State.READY && !unsaved.contains(instance.chunk()) && sharedPending() < MAX_PENDING_OPERATIONS;
    }

    int operationsLeft() { return state == State.READY ? Math.max(0, MAX_PENDING_OPERATIONS - sharedPending()) : 0; }

    /** Lists the journal off-thread; until the list is in, only cells of an active backing material are guarded. */
    void start() {
        whenDone(journal.start(), this::started);
    }

    private void started(FileContentBlockJournal.Index index, Throwable error) {
        if (state != State.STARTING) return;
        if (error != null) {
            state = State.FAILED;
            logger.log(Level.SEVERE, "Custom block journal could not start; placement is refused, and every change to a"
                + " block of an active custom block backing material stays denied until it can: " + message(error), error);
            return;
        }
        indexed.addAll(index.chunks());
        index.quarantined().forEach((chunk, reason) -> {
            quarantined.put(chunk, reason);
            logger.warning("Custom block records of chunk " + chunk + " stay unavailable; only its blocks of an active custom"
                + " block backing material stay guarded: " + reason);
        });
        state = State.READY;
        for (ContentBlockInstance.Chunk chunk : List.copyOf(indexed)) if (loaded(chunk)) requestLoad(chunk);
    }

    Optional<ContentBlockInstance> at(BlockPosition position) {
        return Optional.ofNullable(records.get(position));
    }

    Ownership ownership(BlockPosition position) {
        if (state == State.CLOSED) return Ownership.NONE;
        if (state != State.READY) return Ownership.LOADING;
        if (records.containsKey(position)) return Ownership.OWNED;
        ContentBlockInstance.Chunk chunk = ContentBlockInstance.Chunk.of(position);
        if (quarantined.containsKey(chunk) || indexed.contains(chunk) && !cached.contains(chunk)) return Ownership.LOADING;
        // Its record left memory, and the journal may still hold it: not vanilla until that is durable.
        Map<BlockPosition, Long> leaving = clearing.get(chunk);
        if (leaving != null && leaving.containsKey(position)) return Ownership.LOADING;
        return Ownership.NONE;
    }

    /** Whether a change to this cell must be denied: owned or loading, and not being committed now. Before the journal is listed,
     * and in an unreadable chunk, only a cell whose material backs an active profile is guarded. */
    boolean guards(Block block) {
        if (others.guards(block)) return true;
        if (state == State.STARTING || state == State.FAILED) return activeBacking(block.getType());
        if (state == State.READY && nothingKnown()) return false;
        BlockPosition position = position(block);
        if (committing.contains(position) || ownership(position) == Ownership.NONE) return false;
        return !unreadable(position) || activeBacking(block.getType());
    }

    private boolean unreadable(BlockPosition position) {
        return state == State.READY && quarantined.containsKey(ContentBlockInstance.Chunk.of(position));
    }

    /** What a break of {@code block} is to Content: denied while nothing can be said, an operation is pending or the journal
     * cannot record it; breakable under its governing profile; conflicted or retired cells break as their native block. */
    BreakCheck breakCheck(Block block) {
        // Another system's owned cell (a furniture blocking cell) is never broken as a block: its owner removes it whole.
        if (others.guards(block)) return BreakCheck.DENY;
        BreakCheck check = instanceCheck(block);
        // A break Content accounts for, or one that closes a conflicted or retired instance's records, needs the journal.
        if ((check.kind() == BreakCheck.Kind.BREAKABLE || check.kind() == BreakCheck.Kind.CONFLICTED
            || check.kind() == BreakCheck.Kind.RETIRED)
            && (unsaved.contains(check.instance().chunk()) || sharedPending() >= MAX_PENDING_OPERATIONS)) return BreakCheck.DENY;
        return check;
    }

    private BreakCheck instanceCheck(Block block) {
        if (state == State.STARTING || state == State.FAILED) return activeBacking(block.getType()) ? BreakCheck.DENY : BreakCheck.NOT_OURS;
        if (state == State.CLOSED || state == State.READY && nothingKnown()) return BreakCheck.NOT_OURS;
        BlockPosition position = position(block);
        Ownership ownership = ownership(position);
        if (ownership == Ownership.NONE) return BreakCheck.NOT_OURS;
        if (unreadable(position)) return activeBacking(block.getType()) ? BreakCheck.DENY : BreakCheck.NOT_OURS;
        ContentBlockInstance instance = records.get(position);
        if (ownership == Ownership.LOADING || instance.status() != ContentBlockInstance.Status.COMMITTED) return BreakCheck.DENY;
        if (conflicted(instance) != null) return new BreakCheck(BreakCheck.Kind.CONFLICTED, instance, null);
        if (reconciliation.retired(instance.instanceId())) return new BreakCheck(BreakCheck.Kind.RETIRED, instance, null);
        ContentBlockProfile profile = content.generation().plan().capability(instance.itemKey(), ContentBlockProfile.class).orElse(null);
        // Every cell committed, of this instance, in a state its profile places and still its block under the profile's
        // tolerance (connections, a door's open flag, an allowed native use).
        if (profile == null || !intact(instance, profile)) return BreakCheck.DENY;
        return new BreakCheck(BreakCheck.Kind.BREAKABLE, instance, profile);
    }

    /** A break Paper accepted, before the world changes: every cell's record becomes removing and a snapshot is queued, never
     * waited for. False, with nothing changed, unless every cell is still the instance's committed record. */
    boolean beginRemoval(ContentBlockInstance instance) {
        if (state != State.READY || records.get(instance.position()) != instance
            || instance.status() != ContentBlockInstance.Status.COMMITTED) return false;
        List<ContentBlockInstance> cells = cellsOf(instance);
        if (cells == null) return false;
        List<ContentBlockInstance> removing = new ArrayList<>(cells.size());
        for (ContentBlockInstance cell : cells) {
            ContentBlockInstance next = cell.removing();
            records.put(cell.position(), next);
            removing.add(next);
        }
        removals.put(instance.instanceId(), List.copyOf(removing));
        persist(instance.chunk(), error -> {
            if (error != null) logger.warning("Custom block journal could not record a pending removal at " + instance.position()
                + "; the removal's own write follows: " + message(error));
        });
        return true;
    }

    /** The cell changed: the other cells still standing go too (a door's other half), then the records, then the journal. */
    void commitRemoval(ContentBlockInstance instance) { finishRemoval(instance, true); }

    /** The cell never changed (Paper refused after the event, or nothing broke it): the records are committed again. */
    void releaseRemoval(ContentBlockInstance instance) { finishRemoval(instance, false); }

    /** The change could not be seen (the chunk unloaded first): the removing records stay as interrupted evidence. */
    void abandonRemoval(ContentBlockInstance instance) {
        List<ContentBlockInstance> removing = removals.remove(instance.instanceId());
        if (removing == null) return;
        for (ContentBlockInstance cell : removing) {
            interrupted.put(cell.position(), "removing: its chunk unloaded before the removal was confirmed");
        }
        if (state != State.CLOSED) evictIfUnloaded(removing.get(0).chunk());
    }

    private void finishRemoval(ContentBlockInstance instance, boolean removed) {
        List<ContentBlockInstance> removing = removals.get(instance.instanceId());
        if (removing == null) return;
        for (ContentBlockInstance cell : removing) if (records.get(cell.position()) != cell) return;
        if (removed) clearOthers(instance, removing);
        for (ContentBlockInstance cell : removing) {
            if (!removed) records.put(cell.position(), cell.committed());
            // A cell that could not be cleared keeps its record: no native block of an instance is ever left without one.
            else if (!cell.position().equals(instance.position()) && standing(cell)) records.put(cell.position(), cell.committed());
            else {
                lights.clear(cell);
                remove(cell.position());
            }
        }
        persist(removing.get(0).chunk(), error -> removalSettled(removing, removed, error));
    }

    /** The instance's other cells still holding their block become air, top first, with physics. Paper removes a door's partner
     * only in some breaks; in the others its removal is the {@code BlockDestroyEvent} the guard cancels, so it goes here. */
    private void clearOthers(ContentBlockInstance changed, List<ContentBlockInstance> cells) {
        World world = Bukkit.getWorld(changed.position().worldId());
        if (world == null || !loadedAt(world, changed.position())) return;
        for (int index = cells.size() - 1; index >= 0; index--) {
            ContentBlockInstance cell = cells.get(index);
            if (cell.position().equals(changed.position())) continue;
            Block block = block(world, cell.position());
            if (!holds(block, cell)) continue;
            try {
                block.setType(Material.AIR, true);
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "The rest of a custom block at " + cell.position() + " could not be removed; that"
                    + " cell keeps its record and stays guarded", failure);
            }
        }
    }

    private boolean standing(ContentBlockInstance cell) {
        World world = Bukkit.getWorld(cell.position().worldId());
        return world != null && loadedAt(world, cell.position()) && holds(block(world, cell.position()), cell);
    }

    private void removalSettled(List<ContentBlockInstance> removing, boolean removed, Throwable error) {
        ContentBlockInstance root = removing.get(0);
        removals.remove(root.instanceId(), removing);
        if (error != null) {
            logger.warning("Custom block journal could not record the " + (removed ? "removal" : "restoration") + " at "
                + root.position() + "; the cell stays guarded and the chunk's records are written again: " + message(error));
        }
    }

    /** Every cell's record of the instance, root first, when all are there, committed and in the instance's state; else null. */
    List<ContentBlockInstance> cellsOf(ContentBlockInstance instance) {
        List<BlockPosition> positions = ContentBlockDoorSlabShapes.cells(instance);
        List<ContentBlockInstance> cells = new ArrayList<>(positions.size());
        for (BlockPosition cell : positions) {
            ContentBlockInstance record = records.get(cell);
            if (record == null || !record.instanceId().equals(instance.instanceId())
                || record.status() != ContentBlockInstance.Status.COMMITTED || !record.state().equals(instance.state())
                || record.stateRevision() != instance.stateRevision()) return null;
            cells.add(record);
        }
        return cells;
    }

    /** Whether {@code profile} governs {@code instance} as it stands, for every cell: committed, a state it places, not being
     * committed, loaded, reconciled and not conflicted, and still its block under the profile's tolerance. Never loads a chunk. */
    boolean intact(ContentBlockInstance instance, ContentBlockProfile profile) {
        if (reconciliation.inert(instance.instanceId())) return false;
        List<ContentBlockInstance> cells = cellsOf(instance);
        World world = Bukkit.getWorld(instance.position().worldId());
        if (cells == null || world == null || !loadedAt(world, instance.position())) return false;
        for (ContentBlockInstance cell : cells) {
            if (committing.contains(cell.position()) || !ContentBlockStates.places(profile, cell)
                || !ContentBlockShapes.holds(profile, cell.fingerprint(), block(world, cell.position()).getBlockData())) return false;
        }
        return true;
    }

    private int pendingOperations() { return operations.size() + removals.size() + changes.size(); }

    /** This runtime's own pending operations, which furniture's admission counts against the shared ceiling. */
    int ownPending() { return pendingOperations(); }

    /** One durable executor queue behind both journals: the 256-operation ceiling counts furniture's pending work too. */
    private int sharedPending() { return pendingOperations() + others.pending(); }

    /** A state change before it touches the world: every cell's committed record becomes its changing record in one snapshot (a
     * door's halves never disagree); {@code durable} runs on a later tick. False, with nothing changed, if any record moved on. */
    boolean beginChange(List<ContentBlockInstance> current, List<ContentBlockInstance> changing, Consumer<Throwable> durable) {
        if (state != State.READY || current.isEmpty() || current.size() != changing.size()) return false;
        for (ContentBlockInstance cell : current) {
            if (records.get(cell.position()) != cell || cell.status() != ContentBlockInstance.Status.COMMITTED) return false;
        }
        for (ContentBlockInstance cell : changing) records.put(cell.position(), cell);
        changes.put(current.get(0).instanceId(), changing);
        persist(current.get(0).chunk(), durable);
        return true;
    }

    void endChange(List<ContentBlockInstance> changing, List<ContentBlockInstance> result) {
        ContentBlockInstance root = changing.get(0);
        if (changes.get(root.instanceId()) != changing) return;
        for (int index = 0; index < changing.size(); index++) {
            ContentBlockInstance cell = changing.get(index);
            if (records.get(cell.position()) == cell) records.put(cell.position(), result.get(index));
        }
        persist(root.chunk(), error -> {
            changes.remove(root.instanceId(), changing);
            if (error != null) logger.warning("Custom block journal could not record the end of a state change at "
                + root.position() + "; the chunk's records are written again until they land: " + message(error));
        });
    }

    boolean current(List<ContentBlockInstance> cells) {
        for (ContentBlockInstance cell : cells) if (!current(cell)) return false;
        return true;
    }

    boolean replace(ContentBlockInstance current, ContentBlockInstance updated) {
        if (state != State.READY || records.get(current.position()) != current) return false;
        records.put(current.position(), updated);
        persist(current.chunk(), error -> {
            if (error != null) logger.warning("Custom block journal could not record light cells at " + current.position()
                + "; the chunk's records are written again until they land: " + message(error));
        });
        return true;
    }

    List<ContentBlockInstance> recordsIn(ContentBlockInstance.Chunk chunk) { return snapshot(chunk); }

    List<ContentBlockInstance> cachedRecords() { return List.copyOf(records.values()); }

    /** Runs {@code work} as the commit of {@code cells}: the guard lets their own events through; nothing reads them as governed. */
    <T> T committing(java.util.Collection<BlockPosition> cells, java.util.function.Supplier<T> work) {
        Set<BlockPosition> previous = committing;
        committing = Set.copyOf(cells);
        try {
            return work.get();
        } finally {
            committing = previous;
        }
    }

    private boolean nothingKnown() {
        return records.isEmpty() && indexed.isEmpty() && quarantined.isEmpty() && clearing.isEmpty();
    }

    private boolean activeBacking(Material material) {
        var generation = content.generation();
        if (generation != backingsOf) {
            Set<Material> backings = new HashSet<>();
            for (ContentPlan.ItemDefinition item : generation.plan().items().values()) {
                item.capability(ContentBlockProfile.class).map(profile -> Material.matchMaterial(profile.backing()))
                    .ifPresent(backings::add);
            }
            activeBackings = Set.copyOf(backings);
            backingsOf = generation;
        }
        return activeBackings.contains(material);
    }

    void onResolved(BiConsumer<ContentBlockInstance, Resolution> listener) {
        this.resolutions = Objects.requireNonNull(listener, "listener");
    }

    /**
     * Native cells another Content system owns (furniture's blocking cells). The owned-cell guard and the break check consult
     * it first, so every force this runtime's listeners refuse for a custom block is refused for them too; Content's own
     * placements (custom blocks, light cells) never take a cell it occupies.
     */
    interface OwnedCells {
        OwnedCells NONE = new OwnedCells() {
            @Override public boolean guards(Block block) { return false; }
            @Override public boolean occupies(BlockPosition position) { return false; }
        };

        boolean guards(Block block);

        boolean occupies(BlockPosition position);

        /** Its pending operations, counted against the ceiling this runtime shares with it. */
        default int pending() { return 0; }

        /** False while its records cannot be read yet: a placement is then unavailable rather than occupied. */
        default boolean ready() { return true; }

        /** {@code MONITOR}: a change Content refused stood anyway on these of its cells (a later plugin reopened it). */
        default void reopened(String change, List<Block> cells) {}

        /** Its cell whose right click is its own use (as a container's): never denied here, never placed against unless sneaking. */
        default boolean uses(Block block) { return false; }
    }

    /** Whether a click on this cell is another runtime's own use. */
    boolean othersUse(Block block) { return others.uses(block); }

    /** A change Content refused that a later plugin reopened: another system's cells go to its own conflict path. */
    void reopened(String change, List<Block> cells) {
        List<Block> theirs = new ArrayList<>();
        List<BlockPosition> ours = new ArrayList<>();
        for (Block cell : cells) {
            if (others.guards(cell)) theirs.add(cell);
            else ours.add(position(cell));
        }
        if (!theirs.isEmpty()) others.reopened(change, theirs);
        if (!ours.isEmpty()) reconciliation.reopened(change, ours);
    }

    private OwnedCells others = OwnedCells.NONE;

    void share(OwnedCells cells) { this.others = Objects.requireNonNull(cells, "cells"); }

    boolean othersOccupy(BlockPosition position) { return others.occupies(position); }

    /** A right click with {@code held}. Never waits: a reservation returns at once and commits on a later tick. Every cell's native
     * state is oriented now from the click ({@code hit} is relative to the clicked block; null reads as its lower half, centred). */
    Placement place(Player player, EquipmentSlot hand, ItemStack held, Block clicked, BlockFace face, Vector hit) {
        var generation = content.generation();
        String itemKey = held == null || held.getType().isAir() || held.getAmount() < 1 ? null : content.itemKey(held);
        ContentBlockProfile profile = generation.plan().capability(itemKey, ContentBlockProfile.class).orElse(null);
        if (profile == null) return Placement.NOT_PLACEABLE;
        // A container or lever clicked without sneaking is used, as the reference does; the Item does not place.
        if ((clicked.getType().isInteractable() || others.uses(clicked)) && !player.isSneaking()) return Placement.NATIVE_USE;
        // Vanilla lets neither place a block (adventure only through a can_place_on predicate, which Content does not read).
        if (!mayPlace(player)) return Placement.GAME_MODE;
        if (state != State.READY || !others.ready()) return Placement.UNAVAILABLE;
        ContentBlockInstance merging = mergeTarget(profile, itemKey, clicked, face, hit);
        if (merging == null && !profile.allowsFace(face)) return Placement.FACE;
        World world = clicked.getWorld();
        int targetY = merging != null ? merging.position().y() : clicked.getY() + face.getModY();
        int height = ContentBlockDoorSlabShapes.footprint(profile.shape());
        if (targetY < world.getMinHeight() || targetY + height > world.getMaxHeight()) return Placement.HEIGHT;
        Block target = merging != null ? block(world, merging.position()) : clicked.getRelative(face);
        // Placement never loads a chunk.
        if (!world.isChunkLoaded(target.getX() >> 4, target.getZ() >> 4)) return Placement.UNLOADED;
        if (!world.getWorldBorder().isInside(target.getLocation())) return Placement.BORDER;
        BlockPosition position = position(target);
        if (unsaved.contains(ContentBlockInstance.Chunk.of(position)) || unreadable(position)) return Placement.UNAVAILABLE;
        // A footprint is a column from the target upward, at most MAX_FOOTPRINT cells: one chunk, one journal file.
        List<Block> cells = new ArrayList<>(height);
        for (int index = 0; index < height; index++) cells.add(index == 0 ? target : target.getRelative(BlockFace.UP, index));
        for (Block cell : cells) {
            BlockPosition at = position(cell);
            boolean free = merging != null ? records.get(at) == merging
                : ownership(at) == Ownership.NONE && !others.occupies(at) && (cell.getType().isAir() || lights.replaceable(cell));
            if (!free) return Placement.OCCUPIED;
        }
        Block support = null;
        if (merging == null) {
            if (profile.shape() == ContentBlockProfile.Shape.DOOR && target.getY() <= world.getMinHeight()) return Placement.SUPPORT;
            support = profile.shape() == ContentBlockProfile.Shape.DOOR ? target.getRelative(BlockFace.DOWN) : clicked;
            if (!ContentBlockShapes.supports(profile, support)) return Placement.SUPPORT;
        }
        if (ContentBlockSupportShapes.collides(profile)) for (Block cell : cells) if (occupiedByEntity(cell)) return Placement.ENTITY;
        for (Block cell : cells) if (BukkitLegacyPlaceableRemover.occupies(cell)) return Placement.ENTITY;
        int slot = hand == EquipmentSlot.HAND ? player.getInventory().getHeldItemSlot() : -1;
        // One item, one outstanding reservation: a stack cannot reserve more instances than it could place.
        int fresh = merging == null ? cells.size() : 0;
        if (sharedPending() >= MAX_PENDING_OPERATIONS || records.size() + fresh > MAX_CACHED_INSTANCES
            || reservations(player.getUniqueId(), hand, slot) >= held.getAmount()) return Placement.CAPACITY;

        List<BlockData> data;
        try {
            var eyes = player.getLocation();
            data = merging != null ? List.of(ContentBlockDoorSlabShapes.merged(profile))
                : ContentBlockShapes.placed(profile, new ContentBlockShapes.Aim(clicked, face, hit, eyes.getYaw(), eyes.getPitch()), target);
            if (data.size() != cells.size()) throw new IllegalStateException("A placement makes one native state per cell");
        } catch (RuntimeException unrepresentable) {
            logger.log(Level.WARNING, "A custom block's native state could not be made on this target; nothing was reserved",
                unrepresentable);
            return Placement.UNAVAILABLE;
        }
        UUID instanceId = merging != null ? merging.instanceId() : UUID.randomUUID();
        Optional<String> initial = merging != null ? merging.state() : ContentBlockStates.initial(profile);
        int level = ContentBlockStates.light(profile, initial);
        ContentBlockInstance.Light light = merging != null ? merging.light()
            : ContentBlockInstance.Light.of(level, level > 0 ? lights.candidates(cells) : List.of());
        List<ContentBlockInstance> pending = new ArrayList<>(cells.size());
        for (int index = 0; index < cells.size(); index++) {
            pending.add(new ContentBlockInstance(instanceId, position(cells.get(index)), position, itemKey, profile.revision(),
                merging != null ? merging.stateRevision() : 0, ContentBlockShapes.fingerprint(profile, data.get(index)),
                ContentBlockInstance.Status.PENDING, initial, index == 0 ? light : ContentBlockInstance.Light.NONE));
        }
        var operation = new Operation(pending, merging, player.getUniqueId(), hand, slot, held.clone(), generation,
            support == null ? null : position(support), position(clicked), profile);
        pending.forEach(this::put);
        operations.put(instanceId, operation);
        indexed.add(operation.instance.chunk());
        cached.add(operation.instance.chunk());
        persist(operation.instance.chunk(), error -> reservationDurable(operation, error));
        return Placement.RESERVED;
    }

    /** The committed single slab this Item's click turns double, as vanilla joins slabs: only a slab of the same Item whose
     * mergeable profile governs it ({@link #intact}); never a vanilla slab or another Item's. */
    private ContentBlockInstance mergeTarget(ContentBlockProfile profile, String itemKey, Block clicked, BlockFace face, Vector hit) {
        if (profile.shape() != ContentBlockProfile.Shape.SLAB || !profile.mergeable()) return null;
        ContentBlockInstance onClicked = joinable(profile, itemKey, clicked);
        if (onClicked != null && ContentBlockDoorSlabShapes.joinsClicked(onClicked, face, hit)) return onClicked;
        World world = clicked.getWorld();
        int y = clicked.getY() + face.getModY();
        if (y < world.getMinHeight() || y >= world.getMaxHeight()) return null;
        Block aimed = clicked.getRelative(face);
        if (!world.isChunkLoaded(aimed.getX() >> 4, aimed.getZ() >> 4)) return null;
        return joinable(profile, itemKey, aimed);
    }

    private ContentBlockInstance joinable(ContentBlockProfile profile, String itemKey, Block block) {
        ContentBlockInstance record = records.get(position(block));
        // One governing check: a slab whose physics does not let water in, found waterlogged, joins nothing.
        if (record == null || !record.itemKey().equals(itemKey) || ContentBlockDoorSlabShapes.units(record) != 1
            || !intact(record, profile)) return null;
        return record;
    }

    private int reservations(UUID playerId, EquipmentSlot hand, int slot) {
        int count = 0;
        for (Operation operation : operations.values()) {
            if (!operation.settled && operation.playerId.equals(playerId) && operation.hand == hand && operation.slot == slot) count++;
        }
        return count;
    }

    private void reservationDurable(Operation operation, Throwable error) {
        if (state == State.CLOSED || operation.settled || operations.get(operation.instance.instanceId()) != operation) return;
        if (error != null) {
            release(operation, Resolution.FAILED);
            return;
        }
        committable.add(operation);
        budget.offer(placements);
    }

    private void commit(Operation operation) {
        Player player = Bukkit.getPlayer(operation.playerId);
        if (!current(operation, player)) {
            release(operation, Resolution.STALE);
            return;
        }
        World world = player.getWorld();
        List<Block> targets = new ArrayList<>(operation.cells.size());
        for (ContentBlockInstance cell : operation.cells) targets.add(block(world, cell.position()));
        Block against = block(world, operation.against);
        ItemStack stack = slotStack(player, operation);
        List<BlockData> data = new ArrayList<>(targets.size());
        try {
            for (int index = 0; index < targets.size(); index++)
                data.add(ContentBlockShapes.committing(operation.profile, operation.cells.get(index).fingerprint(), targets.get(index)));
        } catch (RuntimeException unrepresentable) {
            logger.log(Level.WARNING, "Custom block placement failed; nothing was consumed", unrepresentable);
            release(operation, Resolution.FAILED);
            return;
        }
        List<BlockState> replaced = new ArrayList<>(targets.size());
        // Restored from the live data: a cached block state can lag behind the block it came from.
        List<BlockData> before = new ArrayList<>(targets.size());
        // The server's own rule, as a native placement event carries it, for every cell; protection may still grant or refuse.
        boolean canBuild = true;
        Set<BlockPosition> positions = new HashSet<>();
        for (int index = 0; index < targets.size(); index++) {
            Block target = targets.get(index);
            replaced.add(target.getState());
            before.add(target.getBlockData().clone());
            canBuild &= ContentSpawnProtection.canBuild(player, target);
            positions.add(position(target));
        }
        boolean accepted;
        boolean held;
        committing = Set.copyOf(positions);
        try {
            for (int index = 0; index < targets.size(); index++) targets.get(index).setBlockData(data.get(index), false);
            BlockPlaceEvent event = targets.size() == 1
                ? new BlockPlaceEvent(targets.get(0), replaced.get(0), against, stack, player, canBuild, operation.hand)
                : new BlockMultiPlaceEvent(replaced, against, stack, player, canBuild, operation.hand);
            Bukkit.getPluginManager().callEvent(event);
            accepted = !event.isCancelled() && event.canBuild();
            // A listener may have moved the stack: without it nothing can be consumed, so nothing is placed.
            held = sameItem(slotStack(player, operation), operation);
            restore(targets, before);
            // A native placement updates its neighbours; the silent writes protection saw did not. Lower half first.
            if (accepted && held) for (int index = 0; index < targets.size(); index++) targets.get(index).setBlockData(data.get(index), true);
        } catch (RuntimeException failure) {
            try { restore(targets, before); }
            catch (RuntimeException restore) { failure.addSuppressed(restore); }
            logger.log(Level.WARNING, "Custom block placement failed; nothing was consumed", failure);
            committing = Set.of();
            release(operation, Resolution.FAILED);
            return;
        } finally {
            committing = Set.of();
        }
        if (!accepted || !held) {
            release(operation, Resolution.DENIED);
            return;
        }
        consume(player, operation);
        ContentBlockInstance root = null;
        for (int index = 0; index < operation.cells.size(); index++) {
            ContentBlockInstance cell = operation.cells.get(index);
            ContentBlockInstance committed = cell.committed(ContentBlockShapes.fingerprint(operation.profile, data.get(index)));
            if (index == 0 && operation.merging == null) {
                committed = committed.withLight(lights.update(player, targets.get(0), ContentBlockInstance.Light.NONE,
                    ContentBlockStates.light(operation.profile, committed.state()), cell.light().cells()));
            }
            records.put(cell.position(), committed);
            if (index == 0) root = committed;
        }
        operation.settled = true;
        persist(operation.instance.chunk(), error -> settled(operation, Resolution.COMMITTED, error));
        events.placed(root, player.getUniqueId(), operation.generation);
    }

    /** Content's own commit event, whose Item a listener took out of its slot: refused before any observer sees it. */
    boolean commitLosesItem(BlockPlaceEvent event) {
        if (!committing.contains(position(event.getBlockPlaced()))) return false;
        for (Operation operation : operations.values()) {
            if (operation.settled || !committing.contains(operation.instance.position())) continue;
            Player player = Bukkit.getPlayer(operation.playerId);
            return player == null || !sameItem(slotStack(player, operation), operation);
        }
        return false;
    }

    private static void restore(List<Block> targets, List<BlockData> before) {
        for (int index = targets.size() - 1; index >= 0; index--) targets.get(index).setBlockData(before.get(index), false);
    }

    private boolean current(Operation operation, Player player) {
        if (content.generation() != operation.generation || player == null || !player.isOnline() || player.isDead()) return false;
        if (!mayPlace(player)) return false;
        BlockPosition position = operation.instance.position();
        World world = Bukkit.getWorld(position.worldId());
        if (world == null || !player.getWorld().getUID().equals(world.getUID())) return false;
        if (!loadedAt(world, position) || !loadedAt(world, operation.against)
            || operation.support != null && !loadedAt(world, operation.support)) return false;
        if (operation.hand == EquipmentSlot.HAND && player.getInventory().getHeldItemSlot() != operation.slot) return false;
        if (!sameItem(slotStack(player, operation), operation)) return false;
        for (ContentBlockInstance cell : operation.cells) {
            Block target = block(world, cell.position());
            if (records.get(cell.position()) != cell) return false;
            if (operation.merging != null
                ? !ContentBlockShapes.holds(operation.profile, operation.merging.fingerprint(), target.getBlockData())
                : !target.getType().isAir() && !lights.replaceable(target)) return false;
            if (!world.getWorldBorder().isInside(target.getLocation())) return false;
            if (ContentBlockSupportShapes.collides(operation.profile) && occupiedByEntity(target)) return false;
            if (BukkitLegacyPlaceableRemover.occupies(target)) return false;
        }
        if (operation.support == null) return true;
        Block support = block(world, operation.support);
        return !support.getType().isAir() && ContentBlockShapes.supports(operation.profile, support);
    }

    private static boolean mayPlace(Player player) {
        GameMode mode = player.getGameMode();
        return mode == GameMode.SURVIVAL || mode == GameMode.CREATIVE;
    }

    private void consume(Player player, Operation operation) {
        if (player.getGameMode() == GameMode.CREATIVE) return;
        ItemStack current = slotStack(player, operation);
        int remaining = current.getAmount() - 1;
        ItemStack next = remaining <= 0 ? null : current.clone();
        if (next != null) next.setAmount(remaining);
        if (operation.hand == EquipmentSlot.HAND) player.getInventory().setItem(operation.slot, next);
        else player.getInventory().setItemInOffHand(next);
    }

    /** The cells stay loading until the journal no longer holds the pending records; a merge that never happened is undone. */
    private void release(Operation operation, Resolution resolution) {
        operation.settled = true;
        for (ContentBlockInstance cell : operation.cells) {
            if (records.get(cell.position()) != cell) continue;
            if (operation.merging != null) records.put(cell.position(), operation.merging);
            else remove(cell.position());
        }
        persist(operation.instance.chunk(), error -> settled(operation, resolution, error));
    }

    private void settled(Operation operation, Resolution resolution, Throwable error) {
        operations.remove(operation.instance.instanceId(), operation);
        if (error != null) {
            logger.warning("Custom block journal could not record the end of a placement at " + operation.instance.position()
                + "; the chunk's records are written again until they land: " + message(error));
        }
        try { resolutions.accept(operation.instance, resolution); }
        catch (RuntimeException ignored) { /* A diagnostic observer cannot change an outcome. */ }
    }

    /** A loaded chunk's records are read off-thread; until they are in, its cells are loading. */
    void chunkLoaded(ContentBlockInstance.Chunk chunk) {
        if (state == State.READY && indexed.contains(chunk) && !cached.contains(chunk) && !loading.contains(chunk)
            && !quarantined.containsKey(chunk)) requestLoad(chunk);
    }

    /** An unloading chunk leaves the cache once nothing of its own is left to write; an unsaved one is written again now. */
    void chunkUnloaded(ContentBlockInstance.Chunk chunk) {
        deferred.remove(chunk);
        if (!cached.contains(chunk)) return;
        if (unsaved.contains(chunk)) {
            if (state == State.READY) persist(chunk, ignored -> {});
            return;
        }
        if (evictable(chunk)) evict(chunk);
    }

    private void requestLoad(ContentBlockInstance.Chunk chunk) {
        loading.add(chunk);
        deferred.remove(chunk);
        whenDone(journal.load(chunk), (loaded, error) -> installLoaded(chunk, loaded, error));
    }

    private void installLoaded(ContentBlockInstance.Chunk chunk, FileContentBlockJournal.Loaded loaded, Throwable error) {
        loading.remove(chunk);
        if (state != State.READY) return;
        if (error != null || loaded.quarantined() != null) {
            String reason = error != null ? "unreadable: " + message(error) : loaded.quarantined();
            quarantined.put(chunk, reason);
            logger.warning("Custom block records of chunk " + chunk + " are unavailable; only its blocks of an active custom"
                + " block backing material stay guarded: " + reason);
            return;
        }
        if (!loaded(chunk)) return; // Read again when it loads again.
        if (records.size() + loaded.records().size() > MAX_CACHED_INSTANCES) {
            deferred.put(chunk, loaded.records().size());
            return;
        }
        int interruptedHere = 0;
        for (ContentBlockInstance record : loaded.records()) {
            put(record);
            if (record.status() != ContentBlockInstance.Status.COMMITTED) {
                interrupted.put(record.position(), record.status().name().toLowerCase(Locale.ROOT));
                interruptedHere++;
            }
        }
        cached.add(chunk);
        if (interruptedHere > 0) {
            logger.warning(interruptedHere + " custom block operation(s) in chunk " + chunk + " were interrupted before"
                + " they committed; their cells stay guarded as evidence and nothing is replayed");
        }
        reconciliation.read(chunk, loaded.records());
        if (loaded.records().stream().anyMatch(record -> !record.light().isEmpty())) lights.chunkRead();
    }

    private boolean evictable(ContentBlockInstance.Chunk chunk) {
        return !hasOperations(chunk) && !inFlight.containsKey(chunk) && !deferredWrites.containsKey(chunk) && !unsaved.contains(chunk)
            && !clearing.containsKey(chunk);
    }

    private void evictIfUnloaded(ContentBlockInstance.Chunk chunk) {
        if (cached.contains(chunk) && evictable(chunk) && !loaded(chunk)) evict(chunk);
    }

    private void evict(ContentBlockInstance.Chunk chunk) {
        Set<BlockPosition> positions = byChunk.remove(chunk);
        if (positions != null) {
            for (BlockPosition position : positions) {
                records.remove(position);
                interrupted.remove(position);
            }
        }
        cached.remove(chunk);
        reconciliation.evicted(chunk);
        // Deferred chunks are read again only once their records fit: a chunk that still would not is not re-read.
        int free = MAX_CACHED_INSTANCES - records.size();
        for (var waiting : List.copyOf(deferred.entrySet())) {
            if (!loaded(waiting.getKey())) {
                deferred.remove(waiting.getKey());
            } else if (waiting.getValue() <= free) {
                free -= waiting.getValue();
                requestLoad(waiting.getKey());
            }
        }
    }

    /** Stops: reservations that never reached the world are released; the caller drains the journal afterwards. */
    void close() {
        if (state == State.CLOSED) return;
        // Extensions stop observing first: what completes during shutdown is not delivered.
        events.close();
        stateChanges.close();
        lights.close();
        // Accepted breaks are due next tick anyway; completing them now lets their writes join the drain.
        breaks.close();
        physics.close();
        reconciliation.close();
        support.close();
        for (Operation operation : List.copyOf(operations.values())) {
            if (!operation.settled) release(operation, Resolution.STALE);
        }
        committable.clear();
        if (state == State.READY) for (ContentBlockInstance.Chunk chunk : List.copyOf(unsaved)) persist(chunk, ignored -> {});
        // No tick comes any more: every snapshot put off to the next one is queued now, for the drain.
        budget.close();
        flushDeferred(true);
        retries.values().forEach(Registration::close);
        retries.clear();
        state = State.CLOSED;
    }

    Health health() {
        String label = switch (state) {
            case STARTING -> "starting (guarding active backing materials only)";
            case READY -> (unsaved.isEmpty() ? "ready" : "failing") + (quarantined.isEmpty() ? ""
                : " (" + quarantined.size() + " unreadable chunk(s) guarding active backing materials only)");
            case FAILED -> "failed to start (guarding active backing materials only)";
            case CLOSED -> "closed";
        };
        return new Health(label, records.size(), pendingOperations(), unsaved.size(), quarantined.size() + interrupted.size(),
            reconciliation.conflictCount(), reconciliation.retiredCount());
    }

    Report report() {
        Map<String, String> conflicted = new LinkedHashMap<>();
        for (var conflict : reconciliation.conflicts()) {
            conflicted.put(describe(conflict.root()), conflict.reason().label + " (" + conflict.itemKey() + "), found "
                + String.join(", ", conflict.observed().values()));
        }
        Map<String, String> chunks = new TreeMap<>();
        quarantined.forEach((chunk, reason) -> chunks.put(describe(chunk), reason + "; guarding active backing materials only"));
        Map<String, String> operations = new TreeMap<>();
        interrupted.forEach((position, what) -> operations.put(describe(position), what));
        Map<String, String> diagnostics = journal.diagnostics();
        Map<String, String> failing = new TreeMap<>();
        for (ContentBlockInstance.Chunk chunk : unsaved) {
            failing.put(describe(chunk), diagnostics.getOrDefault(chunk.worldId() + "/" + chunk.x() + "_" + chunk.z(), "write failed"));
        }
        Map<String, String> retired = new LinkedHashMap<>();
        for (var retirement : reconciliation.retirements()) {
            retired.put(describe(retirement.root()), retirement.reason() + " (" + retirement.itemKey() + ")");
        }
        return new Report(health(), reconciliation.reconciling(), reconciliation.waiting(), reconciliation.reports(), conflicted,
            chunks, operations, failing, retired);
    }

    /** A publication landed: its plan decides retirement, instances it no longer governs lose their light, and what no earlier
     * plan could compare is reconciled under it. */
    void afterPublication() {
        decided = content.generation().plan();
        lights.afterPublication();
        reconciliation.afterPublication();
    }

    /** A failed activation's compensation brought the last-good plan back: it decides again, nothing is removed or rewritten,
     * and no light is retired (no new decision). */
    void restored() {
        decided = content.generation().plan();
        reconciliation.afterPublication();
    }

    boolean decided() {
        return decided != null && content.generation().plan() == decided;
    }

    /** Interrupted records stay cached and guarded, never replayed; what the world held is written once as evidence. */
    void quarantine(List<ContentBlockInstance> cells, Map<BlockPosition, String> observed) {
        for (ContentBlockInstance cell : cells) {
            interrupted.put(cell.position(), cell.status().name().toLowerCase(Locale.ROOT) + ", found "
                + observed.getOrDefault(cell.position(), "nothing readable"));
        }
        journal.evidence(cells.get(0).chunk(), cells.get(0).instanceId(), cells, observed);
    }

    private ContentBlockInstance conflicted(ContentBlockInstance instance) {
        if (instance == null || instance.status() != ContentBlockInstance.Status.COMMITTED) return null;
        if (reconciliation.conflicted(instance.instanceId())) return instance;
        ContentBlockProfile profile = content.generation().plan().capability(instance.itemKey(), ContentBlockProfile.class).orElse(null);
        if (profile == null || intact(instance, profile)) return null;
        return reconciliation.unreported(instance, profile) ? instance : null;
    }

    /** Whether a placement into this owned cell may stand: a conflicted or retired instance's, and the journal can record it. */
    boolean yieldsTo(Block cell) {
        if (state != State.READY || committing.contains(position(cell))) return false;
        ContentBlockInstance found = records.get(position(cell));
        ContentBlockInstance record = conflicted(found);
        if (record == null && found != null && found.status() == ContentBlockInstance.Status.COMMITTED
            && reconciliation.retired(found.instanceId())) record = found;
        return record != null && !unsaved.contains(record.chunk()) && sharedPending() < MAX_PENDING_OPERATIONS;
    }

    void placedOver(BlockPlaceEvent event) {
        if (state != State.READY) return;
        List<BlockState> replaced = event instanceof BlockMultiPlaceEvent multi ? multi.getReplacedBlockStates()
            : List.of(event.getBlockReplacedState());
        for (BlockState before : replaced) reconciliation.acted(before.getBlock(), before.getBlockData());
    }

    boolean isCommitting(BlockPosition position) { return committing.contains(position); }

    /** A player's break of, or placement into, a conflicted or retired instance stood: its records close, memory then journal,
     * with the light cells still Content's; nothing else is touched. False when the journal cannot record it now. */
    boolean closeRecords(ContentBlockInstance.Chunk chunk, UUID instanceId, List<BlockPosition> positions) {
        if (state != State.READY || unsaved.contains(chunk)) return false;
        List<ContentBlockInstance> cells = new ArrayList<>();
        for (BlockPosition at : positions) {
            ContentBlockInstance record = records.get(at);
            if (record != null && record.instanceId().equals(instanceId)
                && record.status() == ContentBlockInstance.Status.COMMITTED) cells.add(record);
        }
        if (cells.isEmpty()) return true;
        for (ContentBlockInstance cell : cells) {
            lights.clear(cell);
            remove(cell.position());
        }
        persist(chunk, error -> {
            if (error != null) logger.warning("Custom block journal could not record the closing of a block at "
                + cells.get(0).root() + "; the chunk's records are written again until they land: " + message(error));
        });
        return true;
    }

    private static String describe(BlockPosition position) {
        return worldName(position.worldId()) + " " + position.x() + " " + position.y() + " " + position.z();
    }

    private static String describe(ContentBlockInstance.Chunk chunk) {
        return worldName(chunk.worldId()) + " chunk " + chunk.x() + " " + chunk.z();
    }

    private static String worldName(UUID worldId) {
        World world = Bukkit.getWorld(worldId);
        return world == null ? worldId.toString() : world.getName();
    }

    /**
     * The chunk's records changed: they are written, and {@code then} runs once a write holding them lands or fails. At most one
     * snapshot per chunk per tick: inside a {@link #batch} changes are held; a chunk already written this tick joins the next
     * tick's snapshot ({@link #flushDeferred}). Snapshots keep the order of the changes; a removal's pending record, never waited
     * for, may be queued up to a tick later.
     */
    private void persist(ContentBlockInstance.Chunk chunk, Consumer<Throwable> then) {
        if (batching > 0 && !budget.closed()) {
            held.computeIfAbsent(chunk, ignored -> new ArrayList<>()).add(then);
            return;
        }
        settleWrite(chunk, List.of(then));
    }

    /** Runs {@code work} as one batch: every change it makes is written once per chunk when it ends. */
    void batch(Runnable work) { batch(work, false); }

    private void batch(Runnable work, boolean tick) {
        batching++;
        try {
            work.run();
        } finally {
            if (--batching == 0) {
                Map<ContentBlockInstance.Chunk, List<Consumer<Throwable>>> due = new LinkedHashMap<>(held);
                held.clear();
                if (tick) {
                    due.forEach((chunk, callbacks) -> deferredWrites.computeIfAbsent(chunk, ignored -> new ArrayList<>()).addAll(callbacks));
                    flushDeferred(false);
                } else {
                    due.forEach(this::settleWrite);
                }
            }
        }
    }

    private void settleWrite(ContentBlockInstance.Chunk chunk, List<Consumer<Throwable>> callbacks) {
        long window = budget.window();
        if (writtenIn != window) {
            written.clear();
            writtenIn = window;
        }
        List<Consumer<Throwable>> waiting = deferredWrites.get(chunk);
        if (waiting == null && (written.add(chunk) || budget.closed())) {
            write(chunk, callbacks);
            return;
        }
        if (waiting == null) {
            waiting = new ArrayList<>();
            deferredWrites.put(chunk, waiting);
        }
        waiting.addAll(callbacks);
        budget.wake();
    }

    private void flushDeferred(boolean force) {
        if (deferredWrites.isEmpty()) return;
        long window = budget.window();
        if (writtenIn != window) {
            written.clear();
            writtenIn = window;
        }
        Map<ContentBlockInstance.Chunk, List<Consumer<Throwable>>> due = new LinkedHashMap<>(deferredWrites);
        deferredWrites.clear();
        due.forEach((chunk, callbacks) -> {
            boolean first = written.add(chunk);
            if (force || first) write(chunk, callbacks);
            else deferredWrites.put(chunk, callbacks);
        });
        if (!deferredWrites.isEmpty()) budget.wake();
    }

    /** Queues the chunk's records as its snapshot: a landed write makes the cells whose record left before it vanilla; a failed
     * one leaves the chunk unsaved and schedules a retry. */
    private void write(ContentBlockInstance.Chunk chunk, List<Consumer<Throwable>> callbacks) {
        long number = queued.merge(chunk, 1L, Long::sum);
        inFlight.merge(chunk, 1, Integer::sum);
        snapshots++;
        whenDone(journal.write(chunk, snapshot(chunk)), (ignored, error) -> {
            inFlight.computeIfPresent(chunk, (key, count) -> count == 1 ? null : count - 1);
            if (error == null) landed(chunk, number);
            else failed(chunk);
            for (Consumer<Throwable> then : callbacks) {
                try {
                    then.accept(error);
                } catch (RuntimeException failure) {
                    logger.log(Level.WARNING, "Custom block work after a journal write of chunk " + chunk + " failed", failure);
                }
            }
            if (error == null && !byChunk.containsKey(chunk) && evictable(chunk)) indexed.remove(chunk);
            if (state != State.CLOSED) evictIfUnloaded(chunk);
        });
    }

    long snapshotsTaken() { return snapshots; }

    private void landed(ContentBlockInstance.Chunk chunk, long number) {
        Map<BlockPosition, Long> leaving = clearing.get(chunk);
        if (leaving != null) {
            leaving.values().removeIf(first -> first <= number);
            if (leaving.isEmpty()) clearing.remove(chunk);
        }
        if (unsaved.remove(chunk)) logger.info("Custom block records of chunk " + chunk + " are saved again");
        Registration retry = retries.remove(chunk);
        if (retry != null) retry.close();
        retryAttempts.remove(chunk);
    }

    private void failed(ContentBlockInstance.Chunk chunk) {
        unsaved.add(chunk);
        if (state == State.CLOSED || retries.containsKey(chunk)) return;
        int attempt = retryAttempts.merge(chunk, 1, Integer::sum);
        long delay = Math.min(MAX_RETRY_TICKS, RETRY_TICKS << Math.min(attempt - 1, 6));
        retries.put(chunk, later(delay, () -> {
            retries.remove(chunk);
            if (state == State.READY && unsaved.contains(chunk)) persist(chunk, ignored -> {});
        }));
    }

    private List<ContentBlockInstance> snapshot(ContentBlockInstance.Chunk chunk) {
        Set<BlockPosition> positions = byChunk.getOrDefault(chunk, Set.of());
        return positions.stream().map(records::get).filter(Objects::nonNull).toList();
    }

    private boolean hasOperations(ContentBlockInstance.Chunk chunk) {
        for (Operation operation : operations.values()) if (operation.instance.chunk().equals(chunk)) return true;
        for (List<ContentBlockInstance> removing : removals.values()) if (removing.get(0).chunk().equals(chunk)) return true;
        for (List<ContentBlockInstance> changing : changes.values()) if (changing.get(0).chunk().equals(chunk)) return true;
        return false;
    }

    private void put(ContentBlockInstance instance) {
        records.put(instance.position(), instance);
        byChunk.computeIfAbsent(instance.chunk(), ignored -> new HashSet<>()).add(instance.position());
    }

    /** The record leaves memory; its cell stays loading until the snapshot queued next (always right after) lands. */
    private void remove(BlockPosition position) {
        records.remove(position);
        ContentBlockInstance.Chunk chunk = ContentBlockInstance.Chunk.of(position);
        clearing.computeIfAbsent(chunk, ignored -> new HashMap<>()).putIfAbsent(position, queued.getOrDefault(chunk, 0L) + 1);
        Set<BlockPosition> positions = byChunk.get(chunk);
        if (positions != null && positions.remove(position) && positions.isEmpty()) byChunk.remove(chunk);
    }

    /** Hands a journal result to the server thread, never inside the stack that attached it: a future already complete is handled
     * on the next tick, so no commit or removal runs inside the Paper event that queued it. */
    private <T> void whenDone(CompletableFuture<T> future, BiConsumer<T, Throwable> then) {
        // A result belongs to a later tick than its request; ContentBlockBudget#caused keeps that true in harnesses.
        long cause = budget.window();
        AtomicBoolean attaching = new AtomicBoolean(true);
        future.whenComplete((value, error) -> {
            Runnable task = () -> {
                budget.caused(cause);
                batch(() -> then.accept(value, error), false);
            };
            if (attaching.get()) later(1, task);
            else onMain(task);
        });
        attaching.set(false);
    }

    private void onMain(Runnable task) {
        try {
            main.execute(task);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Custom block work could not return to the server thread", rejected);
        }
    }

    private Registration later(long ticks, Runnable task) {
        try {
            return main.later(ticks, task);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Custom block work could not be scheduled on the server thread", rejected);
            return () -> {};
        }
    }

    private static boolean loaded(ContentBlockInstance.Chunk chunk) {
        World world = Bukkit.getWorld(chunk.worldId());
        return world != null && world.isChunkLoaded(chunk.x(), chunk.z());
    }

    private static Block block(World world, BlockPosition position) {
        return world.getBlockAt(position.x(), position.y(), position.z());
    }

    private static boolean loadedAt(World world, BlockPosition position) {
        return world.isChunkLoaded(position.x() >> 4, position.z() >> 4);
    }

    private static boolean holds(Block block, ContentBlockInstance instance) {
        return ContentBlockShapes.holds(instance.fingerprint(), block.getBlockData());
    }

    private static boolean occupiedByEntity(Block target) {
        return !target.getWorld().getNearbyEntities(BoundingBox.of(target), ContentBlockRuntime::blocksBuilding).isEmpty();
    }

    /** Vanilla's {@code blocksBuilding}: living entities (armor stands too) but not spectators, vehicles, hanging entities, end
     * crystals, falling blocks or primed TNT. */
    static boolean blocksBuilding(Entity entity) {
        if (entity instanceof Player player) return player.getGameMode() != GameMode.SPECTATOR;
        return entity instanceof LivingEntity || entity instanceof Boat || entity instanceof Minecart || entity instanceof Hanging
            || entity instanceof EnderCrystal || entity instanceof FallingBlock || entity instanceof TNTPrimed;
    }

    private boolean sameItem(ItemStack stack, Operation operation) {
        return stack != null && !stack.getType().isAir() && stack.getAmount() >= 1 && stack.isSimilar(operation.snapshot)
            && operation.instance.itemKey().equals(content.itemKey(stack));
    }

    private static ItemStack slotStack(Player player, Operation operation) {
        return operation.hand == EquipmentSlot.HAND ? player.getInventory().getItem(operation.slot)
            : player.getInventory().getItemInOffHand();
    }

    static BlockPosition position(Block block) {
        return new BlockPosition(block.getWorld().getUID(), block.getX(), block.getY(), block.getZ());
    }

    private static String message(Throwable failure) {
        Throwable cause = failure instanceof java.util.concurrent.CompletionException && failure.getCause() != null
            ? failure.getCause() : failure;
        return cause.getMessage() == null ? cause.getClass().getSimpleName() : cause.getMessage();
    }
}
