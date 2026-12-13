package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.BlockPosition;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockState;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.entity.Player;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.util.BoundingBox;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Content's furniture instances (profile version 2), module-scoped like custom blocks: instances, their journal and their owned
 * cells outlive every generation. Server thread only; disk is the journal's, and no journal result is handled inside the stack
 * that asked for it, so nothing commits inside the event that queued it.
 *
 * <p>A right click reserves every occupied cell (a pending record in the journal). Once that is durable a later tick, drawn from
 * the shared {@link ContentBlockBudget}, rechecks everything, asks protection with one placement preflight naming every occupied
 * cell, and only then spawns the tagged group, sets the blocking cells, commits the record, consumes one Item and emits one
 * placed occurrence. A player's attack on an owned hitbox, or left click on an owned barrier, asks for a removal; a later tick
 * asks protection with one break preflight per barrier it will clear, fail-closed, and removes the group, its blocking cells and
 * its record exactly once, with one drop set.
 *
 * <p>Only loaded chunks are indexed. An instance is usable once its chunk's records and entities are both in and
 * {@link ContentFurnitureReconciliation} found it matching the world; its entities unloading suspends it and runs the close hooks.
 * A mismatch is conflicted (inert; a player's removal closes what is left, with no drop), an interrupted record quarantined with
 * evidence; neither is ever respawned, replayed or used to delete an unknown entity. Entities are matched by exact UUID and tag.
 * Seats are further owned entities, spawned after the hitboxes; {@link ContentFurnitureSeats} holds who sits where, never on
 * disk, and a removal puts seated players down first.
 *
 * <p>An instance whose Item a landed publication no longer places as furniture is retired (derived, never recorded): kept whole
 * with its entities, barriers, container and state, guarded and inert; that publication puts its sitters down and closes its
 * container, saved. It resumes, in the state it kept, once a publication makes its Item furniture again.
 * The full contract is the furniture sections of {@code specs/items/contracts.md}.
 */
final class ContentFurnitureRuntime implements ContentBlockRuntime.OwnedCells {
    static final int MAX_CACHED_INSTANCES = ContentBlockRuntime.MAX_CACHED_INSTANCES;
    /** Shared with the block runtime: one ceiling over both runtimes' pending operations. */
    static final int MAX_PENDING_OPERATIONS = ContentBlockRuntime.MAX_PENDING_OPERATIONS;
    /** The native block of a blocking cell: full collision, invisible, immovable, blast-proof, unbreakable in survival. */
    static final Material BLOCKING = Material.BARRIER;
    static final NamespacedKey INSTANCE_KEY = new NamespacedKey("theatron", "furniture_instance");
    static final NamespacedKey ITEM_KEY = new NamespacedKey("theatron", "furniture_item");

    /** What a right click led to. Only {@code RESERVED} continues to a commit; {@code NOT_FURNITURE} is not ours. */
    enum Placement {
        RESERVED, NOT_FURNITURE, NATIVE_USE, GAME_MODE, UNAVAILABLE, FACE, HEIGHT, CHUNK, UNLOADED, BORDER, OCCUPIED, SUPPORT,
        ENTITY, CAPACITY
    }

    /** {@code CLOSED}: a conflicted instance's removal took what was left of it, without a drop. */
    enum Resolution { COMMITTED, REMOVED, CLOSED, STALE, DENIED, FAILED }

    /** What an attack or left click led to: not an owned part (untouched), refused, or a removal queued. */
    enum Attack { NOT_OURS, IGNORED, QUEUED }

    enum Part { DISPLAY, HITBOX, SEAT }

    /** Why a usable instance stopped being usable. */
    enum Closure { UNLOADED, CONFLICTED, REMOVED, STOPPED }

    /** Spawns one owned entity with its setup applied before it enters the world; tests replace it to fail part-way. */
    interface Spawner {
        Entity spawn(Location at, Part part, Consumer<Entity> setup);
    }

    /** Removes one owned entity; tests replace it to fail part-way. */
    interface Remover {
        void remove(Entity entity);
    }

    /** Told once when a usable instance stops being usable: seats release and sessions drain here. */
    interface CloseHook {
        void closed(ContentFurnitureInstance instance, Closure closure);
    }

    /** {@code retired}: committed instances whose Item a landed publication no longer places as furniture. */
    record Health(String state, int cached, int pending, int failing, int interrupted, int quarantined, int suspended,
                  int conflicted, int retired) {
        Health(String state, int cached, int pending, int failing, int interrupted, int quarantined) {
            this(state, cached, pending, failing, interrupted, quarantined, 0, 0, 0);
        }

        Health(String state, int cached, int pending, int failing, int interrupted, int quarantined, int suspended,
               int conflicted) {
            this(state, cached, pending, failing, interrupted, quarantined, suspended, conflicted, 0);
        }
    }

    /** {@code storageKept}: cached instances whose container is quarantined or not saving, which keeps them from removal.
     * {@code retired}: each retired instance and why. {@code waiting}: instances the active plan does not place as furniture
     * while no landed publication decided that plan, so none of them is retired. */
    record Report(Health health, int sharedPending, int reconciling, List<ContentFurnitureReconciliation.TickReport> ticks,
                  Map<String, String> suspended, Map<String, String> conflicted, Map<String, String> interrupted,
                  Map<String, String> quarantined, Map<String, String> failing, int storageOpen, int storageReserved,
                  Map<String, String> storageKept, Map<String, String> retired, int waiting) {
        Report(Health health, int sharedPending, int reconciling, List<ContentFurnitureReconciliation.TickReport> ticks,
               Map<String, String> suspended, Map<String, String> conflicted, Map<String, String> interrupted,
               Map<String, String> quarantined, Map<String, String> failing) {
            this(health, sharedPending, reconciling, ticks, suspended, conflicted, interrupted, quarantined, failing, 0, 0, Map.of());
        }

        Report(Health health, int sharedPending, int reconciling, List<ContentFurnitureReconciliation.TickReport> ticks,
               Map<String, String> suspended, Map<String, String> conflicted, Map<String, String> interrupted,
               Map<String, String> quarantined, Map<String, String> failing, int storageOpen, int storageReserved,
               Map<String, String> storageKept) {
            this(health, sharedPending, reconciling, ticks, suspended, conflicted, interrupted, quarantined, failing, storageOpen,
                storageReserved, storageKept, Map.of(), 0);
        }
    }

    /** How many units a removal waits for its container's closing write before it gives up (about five seconds). */
    static final int MAX_STORAGE_WAITS = 100;

    private enum State { STARTING, READY, FAILED, CLOSED }

    private static final class Operation {
        final ContentFurnitureInstance instance;
        final ContentFurnitureProfile profile;
        final UUID playerId;
        final EquipmentSlot hand;
        final int slot;
        final ItemStack snapshot;
        final ActiveContentRuntime.Generation generation;
        final BlockPosition support;
        boolean settled;

        Operation(ContentFurnitureInstance instance, ContentFurnitureProfile profile, UUID playerId, EquipmentSlot hand, int slot,
                  ItemStack snapshot, ActiveContentRuntime.Generation generation, BlockPosition support) {
            this.instance = instance; this.profile = profile; this.playerId = playerId; this.hand = hand; this.slot = slot;
            this.snapshot = snapshot; this.generation = generation; this.support = support;
        }
    }

    /** {@code waits}: units this removal already came back waiting for its container's write. */
    private record Request(ContentFurnitureInstance instance, UUID playerId, long window, int waits) {}

    private static final Spawner WORLD = (at, part, setup) -> switch (part) {
        case DISPLAY -> at.getWorld().spawn(at, ItemDisplay.class, setup::accept);
        case HITBOX -> at.getWorld().spawn(at, Interaction.class, setup::accept);
        case SEAT -> at.getWorld().spawn(at, ArmorStand.class, setup::accept);
    };

    private final ActiveContentRuntime content;
    private final ContentItemFactory items;
    private final FileContentFurnitureJournal journal;
    private final ContentBlockRuntime blocks;
    private final MainThread main;
    private final Logger logger;
    private final ContentBlockBudget budget;
    private final ContentFurnitureReconciliation reconciliation;
    private final ContentFurnitureEvents events;
    private final ContentFurnitureInteractions interactions;
    private final ContentFurnitureSeats seats;
    private final ContentFurnitureBeds beds;
    private final ContentFurnitureBedRequests bedRequests;
    /** Seats, then beds: the order every occupancy lifecycle hook runs in. */
    private final List<ContentFurnitureOccupancy> occupancies;
    private final ContentFurnitureStorage storage;
    private final ContentFurnitureStates states;
    private final Map<UUID, ContentFurnitureInstance> records = new HashMap<>();
    /** Every occupied cell of a cached record, with its instance. */
    private final Map<BlockPosition, UUID> occupants = new HashMap<>();
    /** Every owned entity of a cached record, by its exact UUID. */
    private final Map<UUID, UUID> owners = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Set<UUID>> byChunk = new HashMap<>();
    private final Set<ContentBlockInstance.Chunk> indexed = new HashSet<>();
    private final Set<ContentBlockInstance.Chunk> cached = new HashSet<>();
    private final Set<ContentBlockInstance.Chunk> loading = new HashSet<>();
    private final Map<ContentBlockInstance.Chunk, Integer> deferred = new LinkedHashMap<>();
    private final Map<ContentBlockInstance.Chunk, String> quarantined = new HashMap<>();
    /** Records found pending or removing at their chunk's load, or left removing by a failed removal: never replayed. */
    private final Map<UUID, String> interrupted = new HashMap<>();
    /** Committed instances compared with the world and matching it, their entities loaded: the only ones anything may use. */
    private final Set<UUID> usable = new HashSet<>();
    /** Cached chunks whose entities unloaded while their records stayed. */
    private final Set<ContentBlockInstance.Chunk> entitiesAway = new HashSet<>();
    private final Map<UUID, Operation> operations = new HashMap<>();
    private final Map<UUID, Request> requested = new HashMap<>();
    /** Removals whose records left memory, until the snapshot without them lands. */
    private final Map<UUID, ContentFurnitureInstance> removals = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Long> queued = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> inFlight = new HashMap<>();
    /** Cells whose record left memory, with the number of the first snapshot without it: loading until that lands. */
    private final Map<ContentBlockInstance.Chunk, Map<BlockPosition, Long>> clearing = new HashMap<>();
    private final Set<ContentBlockInstance.Chunk> unsaved = new HashSet<>();
    private final Map<ContentBlockInstance.Chunk, Registration> retries = new HashMap<>();
    private final Map<ContentBlockInstance.Chunk, Integer> retryAttempts = new HashMap<>();
    private final ArrayDeque<Operation> committable = new ArrayDeque<>();
    private final ArrayDeque<Request> requests = new ArrayDeque<>();
    private final List<CloseHook> hooks = new ArrayList<>();
    /** The cells whose own preflight is being raised: the guard lets that event through. */
    private Set<BlockPosition> committing = Set.of();
    private State state = State.STARTING;
    private Spawner spawner = WORLD;
    private Remover remover = Entity::remove;
    private Predicate<org.bukkit.Chunk> entityProbe = org.bukkit.Chunk::isEntitiesLoaded;
    private BiConsumer<ContentFurnitureInstance, Resolution> resolutions = (instance, resolution) -> {};
    private ActiveContentRuntime.Generation blockingOf;
    private boolean activeBlocking;
    /** The instance whose removal unit is deciding now: its container opens for no one meanwhile. */
    private UUID removingNow;

    /** Placement commits arrive with a journal result and run at once while the tick has room; removals an attack queued run
     * from a later tick's task. A unit weighs its blocking cells and entities. */
    private final ContentBlockBudget.Lane lane = new ContentBlockBudget.Lane(ContentBlockBudget.Kind.FURNITURE) {
        @Override boolean ready(long due) {
            return !committable.isEmpty() || !requests.isEmpty() && requests.peek().window() < due;
        }

        @Override boolean pending() { return !committable.isEmpty() || !requests.isEmpty(); }

        @Override int weight(long due) {
            // A pending commit has spawned nothing yet: its profile says how many entities it will.
            if (!committable.isEmpty()) return committable.peek().instance.blocking().size() + committable.peek().profile.helpers();
            return ContentFurnitureRuntime.weight(requests.peek().instance());
        }

        @Override int run(long due) {
            if (!committable.isEmpty()) return commit(committable.poll());
            return remove(requests.poll());
        }
    };

    /** Without a container store: no furniture container ever opens (tests of the other furniture systems). */
    ContentFurnitureRuntime(ActiveContentRuntime content, ContentItemFactory items, FileContentFurnitureJournal journal,
                            ContentBlockRuntime blocks, MainThread main, Logger logger) {
        this(content, items, journal, blocks, main, logger, null, new ContentContainerSessions());
    }

    /** {@code containers} is Content's one container store and {@code sessions} its one session authority, both shared with
     * backpacks. */
    ContentFurnitureRuntime(ActiveContentRuntime content, ContentItemFactory items, FileContentFurnitureJournal journal,
                            ContentBlockRuntime blocks, MainThread main, Logger logger, ContentBackpackStateStore containers,
                            ContentContainerSessions sessions) {
        this.content = Objects.requireNonNull(content, "content");
        this.items = Objects.requireNonNull(items, "items");
        this.journal = Objects.requireNonNull(journal, "journal");
        this.blocks = Objects.requireNonNull(blocks, "blocks");
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
        this.budget = blocks.budget();
        budget.add(lane);
        this.reconciliation = new ContentFurnitureReconciliation(this, journal, budget, logger);
        this.events = new ContentFurnitureEvents(this, content, Bukkit::isPrimaryThread, logger);
        this.interactions = new ContentFurnitureInteractions(this, events, content, Bukkit::isPrimaryThread, Bukkit::getCurrentTick,
            logger);
        // A container's session, then a seat, end with their instance's usability: the view first, since a put-down teleport
        // would close it without its cause.
        this.seats = new ContentFurnitureSeats(this, interactions, events, content, budget, Bukkit::isPrimaryThread, logger);
        this.storage = new ContentFurnitureStorage(this, interactions, content, budget, containers, sessions, Bukkit::isPrimaryThread,
            logger);
        seats.afterViews(storage::ending, storage::quit);
        // Beds, and Extensions' bed requests: a player lying on a bed takes no seat, and one seated lies on no bed.
        this.beds = new ContentFurnitureBeds(this, interactions, events, seats, content, main, Bukkit::getCurrentTick, logger);
        seats.refuseWhile(beds::holds);
        this.bedRequests = new ContentFurnitureBedRequests(beds, Bukkit::isPrimaryThread, logger);
        this.occupancies = List.of(seats, beds);
        onClose(storage::closed);
        for (ContentFurnitureOccupancy occupancy : occupancies) onClose(occupancy::closed);
        // One hook for every admitted click, so the order is fixed: the state's transition, then the storage, then a bed or a seat.
        this.states = new ContentFurnitureStates(this, events, seats, beds, storage, content, logger);
        interactions.onAdmitted(states::admitted);
    }

    /** Extensions' reads and subscriptions. */
    ContentFurnitureEvents events() { return events; }

    /** Players' and Extensions' interactions. */
    ContentFurnitureInteractions interactions() { return interactions; }

    /** Who sits where, and Extensions' seat requests. */
    ContentFurnitureSeats seats() { return seats; }

    /** Who lies where. */
    ContentFurnitureBeds beds() { return beds; }

    /** Extensions' bed requests. */
    ContentFurnitureBedRequests bedRequests() { return bedRequests; }

    /** Instances' containers, and Extensions' storage requests. */
    ContentFurnitureStorage storage() { return storage; }

    /** Instances' states and the click transitions between them. */
    ContentFurnitureStates states() { return states; }

    /**
     * A state change: {@code after} (the same instance at the next state revision) replaces {@code before} in memory and in its
     * chunk's next journal snapshot; {@code then} runs on a later tick once that snapshot, or a newer one, lands or spends its
     * attempts. False, with nothing changed, unless {@code before} is the committed usable record and its chunk can be saved.
     */
    boolean changeState(ContentFurnitureInstance before, ContentFurnitureInstance after, Consumer<Throwable> then) {
        UUID id = before.instanceId();
        if (state != State.READY || records.get(id) != before || before.status() != ContentFurnitureInstance.Status.COMMITTED
            || !usable.contains(id) || unsaved.contains(before.chunk()) || !after.instanceId().equals(id)) return false;
        put(after);
        persist(before.chunk(), then);
        return true;
    }

    /** A change whose snapshot never landed is taken back, unless something replaced it since; the chunk's next write carries it.
     * True when it was taken back. */
    boolean revertState(ContentFurnitureInstance after, ContentFurnitureInstance before) {
        if (records.get(after.instanceId()) != after) return false;
        put(before);
        return true;
    }

    /**
     * Storage-open models (ADR-0142): the display shows its Item's storage-open model while {@code open}, the base (closed) model
     * otherwise — {@link ContentFurnitureStorage} opens it with the first view and closes it with the last; the runtime closes it
     * when an instance resumes and after a publication, so a display saved open never stays open. Transient: nothing is recorded.
     * Written only when it differs; nothing when the display is not loaded. The model string does nothing on an Item without the
     * variant, so no profile or plan is read.
     */
    void showStorage(UUID instanceId, boolean open) {
        ContentFurnitureInstance record = records.get(instanceId);
        if (record == null || record.entities().isEmpty()) return;
        World world = Bukkit.getWorld(record.anchor().worldId());
        if (world == null || !(world.getEntity(record.entities().get(0)) instanceof ItemDisplay display) || !display.isValid()) return;
        ItemStack shown = display.getItemStack();
        if (shown == null || shown.getType().isAir()) return;
        ItemStack next = items.furnitureDisplay(shown, open);
        if (next != shown) display.setItemStack(next);
    }

    /** A removal of the instance is queued or deciding: its container opens for no one. */
    boolean removalPending(UUID instanceId) { return requested.containsKey(instanceId) || instanceId.equals(removingNow); }

    /** Test seam: spawns each owned entity. */
    void useSpawner(Spawner spawner) { this.spawner = Objects.requireNonNull(spawner, "spawner"); }

    /** Test seam: removes each owned entity. */
    void useRemover(Remover remover) { this.remover = Objects.requireNonNull(remover, "remover"); }

    /** Test seam: whether a loaded chunk's entities are loaded (Paper's own answer by default). */
    void useEntityProbe(Predicate<org.bukkit.Chunk> probe) { this.entityProbe = Objects.requireNonNull(probe, "probe"); }

    void onResolved(BiConsumer<ContentFurnitureInstance, Resolution> listener) {
        this.resolutions = Objects.requireNonNull(listener, "listener");
    }

    /** A close hook, told once per usable instance that stops being usable, on the server thread. */
    Registration onClose(CloseHook hook) {
        Objects.requireNonNull(hook, "hook");
        hooks.add(hook);
        return () -> hooks.remove(hook);
    }

    ContentFurnitureReconciliation reconciliation() { return reconciliation; }

    /** Lists the journal off-thread; until the list is in, only blocking-material cells are guarded and nothing is placed. */
    void start() { whenDone(journal.start(), this::started); }

    private void started(FileContentFurnitureJournal.Index index, Throwable error) {
        if (state != State.STARTING) return;
        if (error != null) {
            state = State.FAILED;
            logger.log(Level.SEVERE, "Furniture journal could not start; furniture placement is refused and every barrier stays"
                + " guarded while an active furniture profile declares blocking cells: " + message(error), error);
            return;
        }
        indexed.addAll(index.chunks());
        index.quarantined().forEach((chunk, reason) -> {
            quarantined.put(chunk, reason);
            logger.warning("Furniture records of chunk " + chunk + " stay unavailable; its barriers stay guarded: " + reason);
        });
        state = State.READY;
        for (ContentBlockInstance.Chunk chunk : List.copyOf(indexed)) if (loaded(chunk)) requestLoad(chunk);
    }

    Optional<ContentFurnitureInstance> instance(UUID instanceId) { return Optional.ofNullable(records.get(instanceId)); }

    Optional<ContentFurnitureInstance> at(BlockPosition position) {
        UUID id = occupants.get(position);
        return id == null ? Optional.empty() : Optional.ofNullable(records.get(id));
    }

    List<ContentFurnitureInstance> cachedRecords() { return List.copyOf(records.values()); }

    /** Committed, compared with the world and matching it, its entities loaded: interaction, seats and storage need this. */
    boolean usable(UUID instanceId) { return usable.contains(instanceId); }

    // ---- The owned-cell seam the block runtime consults.

    /** A blocking cell of any cached record, or, where records cannot be read yet, a cell of the blocking material. */
    @Override public boolean guards(Block block) {
        if (state == State.CLOSED) return false;
        if (state != State.READY) return block.getType() == BLOCKING && activeBlocking();
        if (records.isEmpty() && indexed.isEmpty() && quarantined.isEmpty() && clearing.isEmpty()) return false;
        BlockPosition at = ContentBlockRuntime.position(block);
        if (committing.contains(at)) return false;
        UUID id = occupants.get(at);
        if (id != null) {
            ContentFurnitureInstance record = records.get(id);
            if (!record.blocking().contains(at)) return false;
            // Compared with the world, a committed instance guards what still holds its barrier: a cell changed outside Content
            // is not kept empty. Until compared, and while interrupted, every blocking cell is guarded.
            if (record.status() == ContentFurnitureInstance.Status.COMMITTED && (usable.contains(id) || reconciliation.conflicted(id)))
                return block.getType() == BLOCKING;
            return true;
        }
        return unknown(at) && block.getType() == BLOCKING;
    }

    /** Whether Content's own placements (a custom block, a light cell) must treat this cell as furniture's. */
    @Override public boolean occupies(BlockPosition position) {
        if (state == State.STARTING) return true;
        if (state != State.READY) return false;
        return occupants.containsKey(position) || unknown(position);
    }

    @Override public int pending() { return pendingOperations(); }

    @Override public boolean ready() { return state != State.STARTING; }

    /** {@code MONITOR}: a refused change stood on blocking cells. Never fought: each instance it reached is compared again on the
     * next tick, conflicted if the change took its barrier. */
    @Override public void reopened(String change, List<Block> cells) {
        Set<UUID> reached = new LinkedHashSet<>();
        for (Block cell : cells) {
            UUID id = occupants.get(ContentBlockRuntime.position(cell));
            if (id != null) reached.add(id);
        }
        if (reached.isEmpty()) return;
        ContentFurnitureInstance first = records.get(reached.iterator().next());
        logger.warning("A plugin after Content let " + change + " reach the blocking cell(s) of " + reached.size() + " furniture"
            + " instance(s) (the first " + first.itemKey() + " at " + first.anchor() + ") against their guard; Content leaves it"
            + " standing: an instance it changed is conflicted, never rebuilt or respawned, drops nothing, and a player's removal of"
            + " what is left closes it");
        for (UUID id : reached) {
            ContentFurnitureInstance record = records.get(id);
            if (record != null && record.status() == ContentFurnitureInstance.Status.COMMITTED) reconciliation.recheck(record);
        }
    }

    /** A cell whose records are not in memory: an unreadable chunk, one not read yet, or a record leaving until durable. */
    private boolean unknown(BlockPosition at) {
        ContentBlockInstance.Chunk chunk = ContentBlockInstance.Chunk.of(at);
        if (quarantined.containsKey(chunk) || indexed.contains(chunk) && !cached.contains(chunk)) return true;
        Map<BlockPosition, Long> leaving = clearing.get(chunk);
        return leaving != null && leaving.containsKey(at);
    }

    private boolean activeBlocking() {
        var generation = content.generation();
        if (generation != blockingOf) {
            activeBlocking = generation.plan().items().values().stream().anyMatch(item ->
                item.capability(ContentFurnitureProfile.class).filter(profile -> !profile.blocking().isEmpty()).isPresent());
            blockingOf = generation;
        }
        return activeBlocking;
    }

    // ---- Placement.

    /** A right click with {@code held} against {@code clicked}. Never waits: a reservation returns at once. */
    Placement place(Player player, EquipmentSlot hand, ItemStack held, Block clicked, BlockFace face) {
        var generation = content.generation();
        String itemKey = held == null || held.getType().isAir() || held.getAmount() < 1 ? null : content.itemKey(held);
        ContentFurnitureProfile profile = generation.plan().capability(itemKey, ContentFurnitureProfile.class).orElse(null);
        if (profile == null) return Placement.NOT_FURNITURE;
        // A container or lever clicked without sneaking is used, as for a custom block.
        if (clicked.getType().isInteractable() && !player.isSneaking()) return Placement.NATIVE_USE;
        if (!mayPlace(player)) return Placement.GAME_MODE;
        if (state != State.READY) return Placement.UNAVAILABLE;
        if (!profile.allowsFace(face)) return Placement.FACE;
        World world = clicked.getWorld();
        BlockPosition anchor = new BlockPosition(world.getUID(), clicked.getX() + face.getModX(), clicked.getY() + face.getModY(),
            clicked.getZ() + face.getModZ());
        int orientation = profile.orientation(player.getLocation().getYaw());
        List<BlockPosition> cells = positions(anchor, profile.occupied(orientation));
        for (BlockPosition at : cells) if (at.y() < world.getMinHeight() || at.y() >= world.getMaxHeight()) return Placement.HEIGHT;
        // One instance, one journal file: every cell lies in the anchor's chunk.
        ContentBlockInstance.Chunk chunk = ContentBlockInstance.Chunk.of(anchor);
        for (BlockPosition at : cells) if (!ContentBlockInstance.Chunk.of(at).equals(chunk)) return Placement.CHUNK;
        // Placement never loads a chunk.
        if (!world.isChunkLoaded(chunk.x(), chunk.z())) return Placement.UNLOADED;
        for (BlockPosition at : cells) if (!world.getWorldBorder().isInside(block(world, at).getLocation())) return Placement.BORDER;
        // Its records saved and readable, and its entities loaded (an entity check cannot see entities still loading).
        if (unsaved.contains(chunk) || quarantined.containsKey(chunk) || indexed.contains(chunk) && !cached.contains(chunk)
            || !entitiesIn(chunk)) return Placement.UNAVAILABLE;
        for (BlockPosition at : cells) if (!free(world, at, null)) return Placement.OCCUPIED;
        if (!profile.allowsSupport(clicked.getType().getKey().toString())) return Placement.SUPPORT;
        for (BlockPosition at : cells) if (crowded(block(world, at))) return Placement.ENTITY;
        int slot = hand == EquipmentSlot.HAND ? player.getInventory().getHeldItemSlot() : -1;
        // One item, one outstanding reservation: a stack cannot reserve more instances than it could place.
        if (shared() >= MAX_PENDING_OPERATIONS || records.size() + 1 > MAX_CACHED_INSTANCES
            || reservations(player.getUniqueId(), hand, slot) >= held.getAmount()) return Placement.CAPACITY;

        // A profile with states places the instance in its initial state, recorded so a later profile never moves it.
        ContentFurnitureInstance pending = new ContentFurnitureInstance(UUID.randomUUID(), itemKey, anchor, orientation,
            profile.revision(), 0, List.of(), cells, positions(anchor, profile.blocking(orientation)),
            ContentFurnitureInstance.Status.PENDING, profile.states().map(ContentFurnitureProfile.States::initial));
        Operation operation = new Operation(pending, profile, player.getUniqueId(), hand, slot, held.clone(), generation,
            ContentBlockRuntime.position(clicked));
        put(pending);
        operations.put(pending.instanceId(), operation);
        indexed.add(chunk);
        cached.add(chunk);
        persist(chunk, error -> reservationDurable(operation, error));
        return Placement.RESERVED;
    }

    /** Air, taken by no custom block and no other furniture record (or {@code self}'s own reservation). */
    private boolean free(World world, BlockPosition at, ContentFurnitureInstance self) {
        UUID occupant = occupants.get(at);
        if (occupant != null && (self == null || !occupant.equals(self.instanceId()))) return false;
        if (occupant == null && unknown(at)) return false;
        return block(world, at).getType().isAir() && blocks.ownership(at) == ContentBlockRuntime.Ownership.NONE;
    }

    /** An entity that blocks building (vanilla's rule), or a legacy display placement's, stands in the cell. */
    private static boolean crowded(Block cell) {
        if (!cell.getWorld().getNearbyEntities(BoundingBox.of(cell), ContentBlockRuntime::blocksBuilding).isEmpty()) return true;
        // A fresh location: a block's own may be shared (MockBukkit's is) and must never be moved.
        return BukkitPlacedDisplay.occupied(new Location(cell.getWorld(), cell.getX() + 0.5, cell.getY(), cell.getZ() + 0.5));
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
            tell(operation, Resolution.FAILED);
            return;
        }
        committable.add(operation);
        budget.offer(lane);
    }

    /** One budget unit: recheck, protection, the group, the blocking cells, the record, one Item, one occurrence. */
    private int commit(Operation operation) {
        if (state == State.CLOSED || operation.settled || operations.get(operation.instance.instanceId()) != operation) return 0;
        Player player = Bukkit.getPlayer(operation.playerId);
        if (!current(operation, player)) {
            release(operation, Resolution.STALE);
            tell(operation, Resolution.STALE);
            return 1;
        }
        World world = player.getWorld();
        ContentFurnitureInstance instance = operation.instance;
        List<BlockState> replaced = new ArrayList<>();
        boolean canBuild = true;
        for (BlockPosition at : instance.cells()) {
            Block cell = block(world, at);
            replaced.add(cell.getState());
            canBuild &= ContentSpawnProtection.canBuild(player, cell);
        }
        List<Block> barriers = blocksAt(world, instance.blocking());
        // Restored from the live data: a cached block state can lag behind the block it came from.
        List<BlockData> before = new ArrayList<>();
        for (Block barrier : barriers) before.add(barrier.getBlockData().clone());
        boolean accepted;
        boolean held;
        committing = Set.copyOf(instance.cells());
        try {
            // Protection sees the blocking cells as they will be; the event names every occupied cell.
            for (Block barrier : barriers) barrier.setType(BLOCKING, false);
            BlockPlaceEvent event = BukkitContentPlacementEvents.preflight(replaced, block(world, operation.support),
                slotStack(player, operation), player, canBuild, operation.hand);
            Bukkit.getPluginManager().callEvent(event);
            accepted = !event.isCancelled() && event.canBuild();
            held = sameItem(slotStack(player, operation), operation);
            restore(barriers, before);
        } catch (RuntimeException failure) {
            try { restore(barriers, before); }
            catch (RuntimeException restore) { failure.addSuppressed(restore); }
            logger.log(Level.WARNING, "Furniture placement failed; nothing was consumed", failure);
            release(operation, Resolution.FAILED);
            tell(operation, Resolution.FAILED);
            return 1;
        } finally {
            committing = Set.of();
        }
        if (!accepted || !held) {
            // Protection explains its own refusal to the player.
            release(operation, Resolution.DENIED);
            return 1;
        }
        // A listener may have changed a cell while protection decided: only the cells it was asked about are taken.
        if (!current(operation, player)) {
            release(operation, Resolution.STALE);
            tell(operation, Resolution.STALE);
            return 1;
        }
        List<Entity> spawned = new ArrayList<>();
        try {
            spawnGroup(operation, world, spawned);
            // Physics on, as a native placement updates its neighbours.
            for (Block barrier : barriers) barrier.setType(BLOCKING, true);
        } catch (RuntimeException failure) {
            // Only what this attempt created goes: an unrelated entity, however alike, is never touched.
            for (Entity entity : spawned) {
                try { entity.remove(); }
                catch (RuntimeException removal) { failure.addSuppressed(removal); }
            }
            try { restore(barriers, before); }
            catch (RuntimeException restore) { failure.addSuppressed(restore); }
            logger.log(Level.WARNING, "Furniture placement could not spawn its group; the entities it made were removed and nothing"
                + " was consumed", failure);
            release(operation, Resolution.FAILED);
            tell(operation, Resolution.FAILED);
            return 1;
        }
        List<UUID> owned = new ArrayList<>(spawned.size());
        for (Entity entity : spawned) owned.add(entity.getUniqueId());
        ContentFurnitureInstance committed = instance.committed(owned);
        put(committed);
        // It stands as spawned: usable at once, compared again at its chunk's next load.
        usable.add(committed.instanceId());
        operation.settled = true;
        consume(player, operation);
        persist(instance.chunk(), error -> settled(operation, committed, Resolution.COMMITTED, error));
        // One typed placed occurrence, after the record committed.
        BukkitContentPlacementEvents.completed(player, operation.snapshot, center(world, instance.anchor()));
        events.placed(committed, player.getUniqueId(), operation.generation);
        return weight(committed);
    }

    private void spawnGroup(Operation operation, World world, List<Entity> spawned) {
        ContentFurnitureInstance instance = operation.instance;
        ContentPlan plan = operation.generation.plan();
        ItemStack shown = items.create(plan, plan.items().get(instance.itemKey()), 1);
        float yaw = ContentFurnitureProfile.yaw(instance.orientation());
        Location display = center(world, instance.anchor());
        display.setYaw(yaw);
        spawned(spawned, spawner.spawn(display, Part.DISPLAY, entity -> {
            ItemDisplay item = (ItemDisplay) entity;
            item.setPersistent(true);
            item.setItemStack(shown);
            item.setItemDisplayTransform(ItemDisplay.ItemDisplayTransform.FIXED);
            item.setRotation(yaw, 0);
            tag(item, instance);
        }));
        BlockPosition anchor = instance.anchor();
        for (ContentFurnitureProfile.Hitbox box : operation.profile.hitboxes(instance.orientation())) {
            Location at = new Location(world, anchor.x() + 0.5 + box.x(), anchor.y() + box.y(), anchor.z() + 0.5 + box.z());
            spawned(spawned, spawner.spawn(at, Part.HITBOX, entity -> {
                Interaction hitbox = (Interaction) entity;
                hitbox.setPersistent(true);
                hitbox.setInteractionWidth((float) box.width());
                hitbox.setInteractionHeight((float) box.height());
                hitbox.setResponsive(true);
                tag(hitbox, instance);
            }));
        }
        // A seat is an invisible marker a player rides: no hitbox, no gravity, never damaged, facing the seat's way.
        for (ContentFurnitureProfile.Seat seat : operation.profile.seats(instance.orientation())) {
            Location at = new Location(world, anchor.x() + 0.5 + seat.x(), anchor.y() + seat.y(), anchor.z() + 0.5 + seat.z(),
                ContentFurnitureProfile.seatYaw(instance.orientation(), seat), 0f);
            spawned(spawned, spawner.spawn(at, Part.SEAT, entity -> {
                ArmorStand stand = (ArmorStand) entity;
                stand.setPersistent(true);
                stand.setMarker(true);
                stand.setVisible(false);
                stand.setGravity(false);
                stand.setInvulnerable(true);
                stand.setSilent(true);
                stand.setBasePlate(false);
                stand.addDisabledSlots(EquipmentSlot.values());
                tag(stand, instance);
            }));
        }
    }

    /** Kept for compensation before it is checked, so an entity that came out invalid is removed too. */
    private static void spawned(List<Entity> spawned, Entity entity) {
        if (entity != null) spawned.add(entity);
        if (entity == null || !entity.isValid()) throw new IllegalStateException("A furniture entity could not be spawned");
    }

    private static void tag(Entity entity, ContentFurnitureInstance instance) {
        entity.getPersistentDataContainer().set(INSTANCE_KEY, PersistentDataType.STRING, instance.instanceId().toString());
        entity.getPersistentDataContainer().set(ITEM_KEY, PersistentDataType.STRING, instance.itemKey());
    }

    static String tagOf(Entity entity) {
        return entity.getPersistentDataContainer().get(INSTANCE_KEY, PersistentDataType.STRING);
    }

    private boolean current(Operation operation, Player player) {
        if (content.generation() != operation.generation || player == null || !player.isOnline() || player.isDead()) return false;
        if (!mayPlace(player)) return false;
        ContentFurnitureInstance instance = operation.instance;
        World world = Bukkit.getWorld(instance.anchor().worldId());
        if (world == null || !player.getWorld().getUID().equals(world.getUID())) return false;
        if (!loadedAt(world, instance.anchor()) || !loadedAt(world, operation.support) || !entitiesIn(instance.chunk())) return false;
        if (operation.hand == EquipmentSlot.HAND && player.getInventory().getHeldItemSlot() != operation.slot) return false;
        if (!sameItem(slotStack(player, operation), operation)) return false;
        if (records.get(instance.instanceId()) != instance) return false;
        for (BlockPosition at : instance.cells()) {
            Block cell = block(world, at);
            if (!free(world, at, instance) || !world.getWorldBorder().isInside(cell.getLocation()) || crowded(cell)) return false;
        }
        Block support = block(world, operation.support);
        return !support.getType().isAir() && operation.profile.allowsSupport(support.getType().getKey().toString());
    }

    private static void restore(List<Block> cells, List<BlockData> before) {
        for (int index = cells.size() - 1; index >= 0; index--) cells.get(index).setBlockData(before.get(index), false);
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

    /** The reservation leaves memory; its cells stay taken until the journal no longer holds it. */
    private void release(Operation operation, Resolution resolution) {
        operation.settled = true;
        if (records.get(operation.instance.instanceId()) == operation.instance) forget(operation.instance);
        persist(operation.instance.chunk(), error -> settled(operation, operation.instance, resolution, error));
    }

    /** A placement that will not stand, told to its player; a refusal protection explains is not repeated. */
    private void tell(Operation operation, Resolution resolution) {
        Player player = Bukkit.getPlayer(operation.playerId);
        Component message = ContentFurnitureFeedback.resolution(resolution);
        if (player != null && player.isOnline() && message != null) player.sendActionBar(message);
    }

    private void settled(Operation operation, ContentFurnitureInstance instance, Resolution resolution, Throwable error) {
        operations.remove(operation.instance.instanceId(), operation);
        if (error != null) {
            logger.warning("Furniture journal could not record the end of a placement at " + instance.anchor()
                + "; the chunk's records are written again until they land: " + message(error));
        }
        resolved(instance, resolution);
    }

    private void resolved(ContentFurnitureInstance instance, Resolution resolution) {
        try { resolutions.accept(instance, resolution); }
        catch (RuntimeException ignored) { /* A diagnostic observer cannot change an outcome. */ }
    }

    // ---- Removal.

    /**
     * {@code HIGHEST}, where decisions are made: an attack on an entity a cached record owns (exact UUID and tag) is never
     * damage. A player's attack that no plugin refused asks for the instance's removal on a later tick; the attack itself changes
     * nothing. Any other entity is left alone.
     */
    Attack attacked(EntityDamageByEntityEvent event) {
        Entity target = event.getEntity();
        UUID instanceId = state == State.CLOSED ? null : owners.get(target.getUniqueId());
        ContentFurnitureInstance record = instanceId == null ? null : records.get(instanceId);
        if (record == null || !instanceId.toString().equals(tagOf(target))) return Attack.NOT_OURS;
        if (event.isCancelled()) return Attack.IGNORED;
        event.setCancelled(true);
        return event.getDamager() instanceof Player player && request(record, player) ? Attack.QUEUED : Attack.IGNORED;
    }

    /**
     * {@code HIGHEST}: a left click, or a dig start, on one of an instance's own barriers. A real client targets the barrier, not a
     * hitbox inside or flush with it, so this is the same removal request as an attack on its hitbox; the cell itself is never
     * dug. {@code refused}: a plugin before Content already denied it.
     */
    Attack clicked(Player player, Block block, boolean refused) {
        if (state != State.READY) return Attack.NOT_OURS;
        BlockPosition at = ContentBlockRuntime.position(block);
        UUID id = occupants.get(at);
        ContentFurnitureInstance record = id == null ? null : records.get(id);
        if (record == null || !record.blocking().contains(at) || block.getType() != BLOCKING) return Attack.NOT_OURS;
        if (refused) return Attack.IGNORED;
        return request(record, player) ? Attack.QUEUED : Attack.IGNORED;
    }

    /** Queues one removal: of a usable instance, or the closing of a conflicted one. At most one per instance at a time. */
    private boolean request(ContentFurnitureInstance record, Player player) {
        UUID id = record.instanceId();
        if (!mayPlace(player) || state != State.READY || record.status() != ContentFurnitureInstance.Status.COMMITTED
            || requested.containsKey(id) || !usable.contains(id) && !reconciliation.conflicted(id) || !entitiesIn(record.chunk())
            || unsaved.contains(record.chunk()) || shared() >= MAX_PENDING_OPERATIONS) return false;
        // Retired, or waiting for a landed publication: kept whole with its container and state, so nothing removes it.
        if (profileOf(record) == null) {
            player.sendActionBar(ContentFurnitureFeedback.retired(blocks.decided()));
            return false;
        }
        Request request = new Request(record, player.getUniqueId(), budget.window(), 0);
        requested.put(id, request);
        requests.add(request);
        budget.wake();
        return true;
    }

    /** One budget unit: recheck, one protection preflight per barrier it clears, then the group, the cells and the record, once. */
    private int remove(Request request) {
        UUID id = request.instance().instanceId();
        if (!requested.remove(id, request)) return 0;
        removingNow = id;
        try {
            return removeNow(request, id);
        } finally {
            removingNow = null;
        }
    }

    private int removeNow(Request request, UUID id) {
        ContentFurnitureInstance record = records.get(id);
        Player player = Bukkit.getPlayer(request.playerId());
        if (record != request.instance() || !removable(record, player)) {
            resolved(request.instance(), Resolution.STALE);
            return 0;
        }
        // Its container first: one holding anything refuses the removal, explosions never reach it, and nothing is ever dropped
        // from it; an open one is closed and saved, and the removal comes back once that write and its marker landed.
        ContentFurnitureStorage.Gate gate = storage.removable(record);
        if (gate == ContentFurnitureStorage.Gate.WAIT) return awaitStorage(request, record, player);
        if (gate != ContentFurnitureStorage.Gate.CLEAR) {
            resolved(record, Resolution.DENIED);
            player.sendActionBar(ContentFurnitureFeedback.storageStays(gate));
            return 1;
        }
        World world = player.getWorld();
        // A change no event reported is read live: the instance is conflicted from now on, and this removal closes it.
        boolean closing = reconciliation.conflicted(id);
        if (!closing && reconciliation.live(world, record) != null) {
            leave(id, Closure.CONFLICTED);
            closing = true;
        }
        List<Block> asked = preflights(world, record);
        if (asked == null) {
            resolved(record, Resolution.STALE);
            return 0;
        }
        if (!allowed(asked, player)) {
            resolved(record, Resolution.DENIED);
            return 1;
        }
        // A listener may have changed the group while protection decided: only what protection was asked about is removed.
        List<Entity> owned = records.get(id) != record || !removable(record, player) ? null
            : closing ? present(world, record) : intact(world, record);
        if (owned == null) {
            resolved(record, Resolution.STALE);
            return 1;
        }
        // Seated players first, each put down at a validated safe cell near their seat; with none for one of them, nothing changes.
        // Then sleepers, who get up beside the bed.
        if (!occupancies.stream().allMatch(occupancy -> occupancy.vacate(record))) {
            resolved(record, Resolution.DENIED);
            player.sendActionBar(ContentFurnitureFeedback.seatedPlayerStays());
            return 1;
        }
        // Putting a player down raised events: what protection was asked about must still stand, its container closed and empty.
        owned = records.get(id) != record || !removable(record, player) ? null : closing ? present(world, record) : intact(world, record);
        if (owned == null || storage.removable(record) != ContentFurnitureStorage.Gate.CLEAR) {
            resolved(record, Resolution.STALE);
            return 1;
        }
        var generation = content.generation();
        ContentPlan plan = generation.plan();
        ContentPlan.ItemDefinition definition = plan.items().get(record.itemKey());
        ContentFurnitureInstance removing = record.removing();
        put(removing);
        removals.put(id, removing);
        leave(id, Closure.REMOVED);
        // Queued before the world changes, never waited for.
        persist(record.chunk(), error -> {
            if (error != null) logger.warning("Furniture journal could not record a pending removal at " + record.anchor()
                + "; the removal's own write follows: " + message(error));
        });
        try {
            for (Entity entity : owned) remover.remove(entity);
            for (Block barrier : blocksAt(world, record.blocking())) {
                if (barrier.getType() == BLOCKING) barrier.setType(Material.AIR, true);
            }
        } catch (RuntimeException failure) {
            removals.remove(id, removing);
            interrupted.put(id, "removing: the world could not be changed: " + message(failure));
            logger.log(Level.WARNING, "A furniture removal at " + record.anchor() + " could not finish; its record stays removing and"
                + " guarded, and nothing dropped", failure);
            return weight(record);
        }
        forget(removing);
        boolean closed = closing;
        persist(record.chunk(), error -> {
            removals.remove(id, removing);
            if (error != null) logger.warning("Furniture journal could not record the removal at " + record.anchor()
                + "; the chunk's records are written again until they land: " + message(error));
            // Gone for good: its empty container's record goes too (one that holds anything never reaches here).
            else storage.removed(removing);
            resolved(removing, closed ? Resolution.CLOSED : Resolution.REMOVED);
        });
        // One drop set per instance: a fresh unit of its Item from the active plan, none in Creative, none for a conflicted one.
        if (!closing && player.getGameMode() != GameMode.CREATIVE && definition != null) {
            world.dropItemNaturally(center(world, record.anchor()), items.create(plan, definition, 1));
        }
        events.removed(record, player.getUniqueId(), generation);
        return weight(record);
    }

    /** Back in the queue for a later unit while the container's closing write lands; refused once it waited too long. */
    private int awaitStorage(Request request, ContentFurnitureInstance record, Player player) {
        if (request.waits() >= MAX_STORAGE_WAITS) {
            resolved(record, Resolution.DENIED);
            player.sendActionBar(ContentFurnitureFeedback.storageStays(ContentFurnitureStorage.Gate.WAIT));
            return 1;
        }
        Request next = new Request(record, request.playerId(), budget.window(), request.waits() + 1);
        requested.put(record.instanceId(), next);
        requests.add(next);
        budget.wake();
        return 1;
    }

    /** Committed, usable or conflicted, governed by an active furniture profile, loaded with its entities, saved, and its player
     * able to remove it. */
    private boolean removable(ContentFurnitureInstance record, Player player) {
        UUID id = record.instanceId();
        if (state != State.READY || record.status() != ContentFurnitureInstance.Status.COMMITTED || unsaved.contains(record.chunk())
            || !usable.contains(id) && !reconciliation.conflicted(id) || profileOf(record) == null) return false;
        World world = Bukkit.getWorld(record.anchor().worldId());
        return player != null && world != null && player.isOnline() && !player.isDead() && mayPlace(player)
            && player.getWorld().getUID().equals(world.getUID()) && loadedAt(world, record.anchor()) && entitiesIn(record.chunk());
    }

    /**
     * What a removal asks protection about: every blocking cell still holding its barrier, the only blocks it changes. An
     * instance with none asks once, at its first occupied cell that is air (the anchor first). A break is never raised on a block
     * the furniture does not own: with no such cell the removal cannot ask, and is refused.
     */
    private static List<Block> preflights(World world, ContentFurnitureInstance record) {
        List<Block> barriers = new ArrayList<>();
        for (Block cell : blocksAt(world, record.blocking())) if (cell.getType() == BLOCKING) barriers.add(cell);
        if (!barriers.isEmpty()) return barriers;
        for (BlockPosition at : record.cells()) {
            Block cell = block(world, at);
            if (cell.getType().isAir()) return List.of(cell);
        }
        return null;
    }

    /** Fail closed: one real break preflight per cell as the player; the first refusal stops the removal. */
    private boolean allowed(List<Block> cells, Player player) {
        Set<BlockPosition> asked = new HashSet<>();
        for (Block cell : cells) asked.add(ContentBlockRuntime.position(cell));
        committing = Set.copyOf(asked);
        try {
            for (Block cell : cells) {
                BlockBreakEvent ask = BukkitContentPlacementEvents.removal(cell, player);
                Bukkit.getPluginManager().callEvent(ask);
                if (ask.isCancelled()) return false;
            }
            return true;
        } finally {
            committing = Set.of();
        }
    }

    /** The whole group, still standing: every entity by exact UUID and tag and every barrier; null otherwise. */
    private static List<Entity> intact(World world, ContentFurnitureInstance record) {
        List<Entity> owned = new ArrayList<>(record.entities().size());
        for (UUID entityId : record.entities()) {
            Entity entity = world.getEntity(entityId);
            if (entity == null || !entity.isValid() || !record.instanceId().toString().equals(tagOf(entity))) return null;
            owned.add(entity);
        }
        for (Block barrier : blocksAt(world, record.blocking())) if (barrier.getType() != BLOCKING) return null;
        return owned;
    }

    /** What is left of a conflicted group: each owned entity still there with its tag. Never another entity. */
    private static List<Entity> present(World world, ContentFurnitureInstance record) {
        List<Entity> owned = new ArrayList<>();
        for (UUID entityId : record.entities()) {
            Entity entity = world.getEntity(entityId);
            if (entity != null && entity.isValid() && record.instanceId().toString().equals(tagOf(entity))) owned.add(entity);
        }
        return owned;
    }

    /** The active plan's furniture profile for the record's Item; null once it is no longer furniture. */
    ContentFurnitureProfile profileOf(ContentFurnitureInstance record) {
        return content.generation().plan().capability(record.itemKey(), ContentFurnitureProfile.class).orElse(null);
    }

    // ---- What interaction asks.

    /** The cached record owning this entity by exact UUID and tag; null for any other entity. */
    ContentFurnitureInstance owning(Entity entity) {
        UUID instanceId = state == State.CLOSED ? null : owners.get(entity.getUniqueId());
        ContentFurnitureInstance record = instanceId == null ? null : records.get(instanceId);
        return record != null && instanceId.toString().equals(tagOf(entity)) ? record : null;
    }

    /** The committed record whose barrier this block is; null for any other block. */
    ContentFurnitureInstance blockingOwner(Block block) {
        if (state != State.READY || block.getType() != BLOCKING) return null;
        BlockPosition at = ContentBlockRuntime.position(block);
        UUID id = occupants.get(at);
        ContentFurnitureInstance record = id == null ? null : records.get(id);
        return record != null && record.status() == ContentFurnitureInstance.Status.COMMITTED && record.blocking().contains(at)
            ? record : null;
    }

    /** A committed instance's own barrier: its right click is the furniture's use, never denied by the block guard. */
    @Override public boolean uses(Block block) { return blockingOwner(block) != null; }

    /** The box of the owned hitbox with this entity id, as its profile places it; null for its display or another entity. */
    BoundingBox hitbox(ContentFurnitureInstance record, UUID entityId) {
        int index = record.entities().indexOf(entityId) - 1;
        List<BoundingBox> boxes = hitboxes(record);
        return index < 0 || index >= boxes.size() ? null : boxes.get(index);
    }

    /** Every part a player can reach: its hitboxes as its profile places them, then its blocking cells. */
    List<BoundingBox> parts(ContentFurnitureInstance record) {
        List<BoundingBox> parts = new ArrayList<>(hitboxes(record));
        for (BlockPosition cell : record.blocking()) parts.add(new BoundingBox(cell.x(), cell.y(), cell.z(), cell.x() + 1, cell.y() + 1,
            cell.z() + 1));
        return parts;
    }

    private List<BoundingBox> hitboxes(ContentFurnitureInstance record) {
        ContentFurnitureProfile profile = profileOf(record);
        if (profile == null) return List.of();
        List<BoundingBox> boxes = new ArrayList<>();
        BlockPosition anchor = record.anchor();
        for (ContentFurnitureProfile.Hitbox box : profile.hitboxes(record.orientation())) {
            double x = anchor.x() + 0.5 + box.x();
            double z = anchor.z() + 0.5 + box.z();
            double half = box.width() / 2;
            boxes.add(new BoundingBox(x - half, anchor.y() + box.y(), z - half, x + half, anchor.y() + box.y() + box.height(), z + half));
        }
        return boxes;
    }

    /** One owned hitbox still standing with its tag, for a preflight to name; null when none is. */
    Entity hitboxEntity(ContentFurnitureInstance record) {
        World world = Bukkit.getWorld(record.anchor().worldId());
        if (world == null) return null;
        for (UUID entityId : record.entities().subList(1, record.entities().size())) {
            Entity entity = world.getEntity(entityId);
            // Hitboxes only: a seat's marker is never what a player interacts with.
            if (entity instanceof Interaction && entity.isValid() && record.instanceId().toString().equals(tagOf(entity))) return entity;
        }
        return null;
    }

    /** The owned entity of a seat: after the display and the hitboxes, in profile order; null when the group does not have the
     * shape of that profile. */
    UUID seatEntity(ContentFurnitureInstance record, ContentFurnitureProfile profile, int seat) {
        if (profile == null || record.entities().size() != profile.helpers() || seat < 0 || seat >= profile.seats().size()) return null;
        return record.entities().get(1 + profile.hitboxes().size() + seat);
    }

    /** A cell Content's own blocks or furniture take, or may take (records not read yet): no player is put down there. */
    boolean contentCell(BlockPosition position) {
        return occupants.containsKey(position) || unknown(position) || blocks.ownership(position) != ContentBlockRuntime.Ownership.NONE;
    }

    private int pendingOperations() { return operations.size() + requested.size() + removals.size(); }

    /** One durable executor queue behind both journals: the ceiling counts the block runtime's pending operations too. */
    private int shared() { return pendingOperations() + blocks.ownPending(); }

    private static int weight(ContentFurnitureInstance instance) {
        return instance.blocking().size() + Math.max(1, instance.entities().size());
    }

    // ---- What reconciliation decides.

    ContentFurnitureInstance cached(UUID instanceId) { return records.get(instanceId); }

    /** Whether a furniture tag names a record in memory. */
    boolean knows(String tag) {
        try {
            return tag != null && records.containsKey(UUID.fromString(tag));
        } catch (IllegalArgumentException malformed) {
            return false;
        }
    }

    /** Its chunk's records and entities are in and it matches the world: usable again, its same entities re-associated. */
    void resumed(ContentFurnitureInstance record) {
        if (records.get(record.instanceId()) != record || record.status() != ContentFurnitureInstance.Status.COMMITTED
            || !entitiesIn(record.chunk())) return;
        usable.add(record.instanceId());
        // No view is open on an instance that was not usable: its display is closed, whatever it was saved showing (ADR-0142).
        showStorage(record.instanceId(), false);
        // Nothing is restored as occupied: a player saved riding one of its seats is put down.
        seats.resumed(record);
    }

    /** A new plan was published and decides retirement: seats whose Item it retired, or whose profile it changed, are released;
     * containers opened under an earlier plan close, saved; what it retired stays as it is, reported. */
    void afterPublication() {
        // Views end first, saved with their cause: a sitter's put-down is a teleport, which closes a view without one.
        storage.afterPublication();
        occupancies.forEach(ContentFurnitureOccupancy::afterPublication);
        // Every view opened under an earlier plan has just ended: any display still showing open without a viewer closes.
        for (UUID id : List.copyOf(usable)) if (!storage.viewing(id)) showStorage(id, false);
        warnRetired("Under the new plan", records.values());
    }

    /** Why the active plan no longer places a committed instance as furniture; null while it does, or for any other record. */
    String retirement(ContentFurnitureInstance record) {
        if (record.status() != ContentFurnitureInstance.Status.COMMITTED) return null;
        ContentPlan.ItemDefinition item = content.generation().plan().items().get(record.itemKey());
        if (item == null) return "its Item is no longer in the active plan";
        return item.capability(ContentFurnitureProfile.class).isPresent() ? null : "its Item no longer carries a furniture profile";
    }

    /** Retired: its {@link #retirement} under a plan a landed publication decided. Content's empty start plan, a candidate not
     * landed yet and the empty plan a failed rollback leaves decide nothing: an instance they do not place only waits. */
    boolean retired(ContentFurnitureInstance record) { return blocks.decided() && retirement(record) != null; }

    /** One WARNING naming the first retired instance among {@code found}. */
    private void warnRetired(String where, Iterable<ContentFurnitureInstance> found) {
        if (!blocks.decided()) return;
        ContentFurnitureInstance first = null;
        int count = 0;
        for (ContentFurnitureInstance record : found) {
            if (retirement(record) == null) continue;
            if (first == null) first = record;
            count++;
        }
        if (first == null) return;
        logger.warning(where + ", " + count + " furniture instance(s) are retired (the first " + first.itemKey() + " at "
            + describe(first.anchor()) + ": " + retirement(first) + "). Each is kept whole with its entities, barriers, container"
            + " and state, inert, until a publication makes its Item furniture again; nothing is converted or reset");
    }

    void conflicted(ContentFurnitureInstance record) { leave(record.instanceId(), Closure.CONFLICTED); }

    /** An interrupted record's line in the status view, with what its chunk held when it was compared. */
    void observed(ContentFurnitureInstance record, String found) {
        if (records.get(record.instanceId()) == record) {
            interrupted.put(record.instanceId(), record.status().name().toLowerCase(Locale.ROOT) + ", found " + found);
        }
    }

    /** Its entities are loaded: its chunk is loaded, Paper says so, and no unload came since. */
    boolean entitiesIn(ContentBlockInstance.Chunk chunk) {
        if (entitiesAway.contains(chunk)) return false;
        World world = Bukkit.getWorld(chunk.worldId());
        return world != null && world.isChunkLoaded(chunk.x(), chunk.z()) && entityProbe.test(world.getChunkAt(chunk.x(), chunk.z()));
    }

    /** No longer usable: its close hooks run once. */
    private void leave(UUID instanceId, Closure closure) {
        if (!usable.remove(instanceId)) return;
        ContentFurnitureInstance record = records.get(instanceId);
        for (CloseHook hook : List.copyOf(hooks)) {
            try {
                hook.closed(record, closure);
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "A furniture close hook failed for the instance at " + record.anchor(), failure);
            }
        }
    }

    // ---- Chunks, entities, memory and the journal.

    void chunkLoaded(ContentBlockInstance.Chunk chunk) {
        if (state == State.READY && indexed.contains(chunk) && !cached.contains(chunk) && !loading.contains(chunk)
            && !quarantined.containsKey(chunk)) requestLoad(chunk);
    }

    void chunkUnloaded(ContentBlockInstance.Chunk chunk) {
        deferred.remove(chunk);
        if (!cached.contains(chunk)) return;
        if (unsaved.contains(chunk)) {
            if (state == State.READY) persist(chunk, ignored -> {});
            return;
        }
        if (evictable(chunk)) evict(chunk);
    }

    /** {@code MONITOR}: a chunk's entities loaded, on Paper often after its {@code ChunkLoadEvent}. Once its records are in too,
     * each is compared with the world from the next tick, never inside the event. Nothing is spawned. */
    void entitiesLoaded(ContentBlockInstance.Chunk chunk) {
        if (state != State.READY) return;
        entitiesAway.remove(chunk);
        if (cached.contains(chunk) && entitiesIn(chunk)) reconciliation.read(chunk, snapshot(chunk), true);
    }

    /** {@code MONITOR}: a chunk's entities unloaded. Its instances are suspended, their close hooks run, and what was derived about
     * them goes: their next load compares them again. */
    void entitiesUnloaded(ContentBlockInstance.Chunk chunk) {
        if (state == State.CLOSED || !cached.contains(chunk)) return;
        entitiesAway.add(chunk);
        reconciliation.dropped(chunk);
        for (UUID id : List.copyOf(byChunk.getOrDefault(chunk, Set.of()))) leave(id, Closure.UNLOADED);
    }

    private void requestLoad(ContentBlockInstance.Chunk chunk) {
        loading.add(chunk);
        deferred.remove(chunk);
        whenDone(journal.load(chunk), (loaded, error) -> installLoaded(chunk, loaded, error));
    }

    private void installLoaded(ContentBlockInstance.Chunk chunk, FileContentFurnitureJournal.Loaded loaded, Throwable error) {
        loading.remove(chunk);
        if (state != State.READY) return;
        if (error != null || loaded.quarantined() != null) {
            String reason = error != null ? "unreadable: " + message(error) : loaded.quarantined();
            quarantined.put(chunk, reason);
            logger.warning("Furniture records of chunk " + chunk + " are unavailable; its barriers stay guarded: " + reason);
            return;
        }
        if (!loaded(chunk)) return;
        if (records.size() + loaded.records().size() > MAX_CACHED_INSTANCES) {
            deferred.put(chunk, loaded.records().size());
            return;
        }
        for (ContentFurnitureInstance record : loaded.records()) {
            put(record);
            // Interrupted between its record and the world: evidence, never replayed. Reconciliation writes what it found.
            if (record.status() != ContentFurnitureInstance.Status.COMMITTED)
                interrupted.put(record.instanceId(), record.status().name().toLowerCase(Locale.ROOT));
        }
        cached.add(chunk);
        warnRetired("In " + describe(chunk), loaded.records());
        if (entitiesIn(chunk)) reconciliation.read(chunk, loaded.records(), false);
    }

    private boolean evictable(ContentBlockInstance.Chunk chunk) {
        for (Operation operation : operations.values()) if (operation.instance.chunk().equals(chunk)) return false;
        for (Request request : requested.values()) if (request.instance().chunk().equals(chunk)) return false;
        for (ContentFurnitureInstance removal : removals.values()) if (removal.chunk().equals(chunk)) return false;
        return !inFlight.containsKey(chunk) && !unsaved.contains(chunk) && !clearing.containsKey(chunk);
    }

    private void evictIfUnloaded(ContentBlockInstance.Chunk chunk) {
        if (cached.contains(chunk) && evictable(chunk) && !loaded(chunk)) evict(chunk);
    }

    private void evict(ContentBlockInstance.Chunk chunk) {
        Set<UUID> ids = byChunk.remove(chunk);
        if (ids != null) {
            for (UUID id : ids) {
                leave(id, Closure.UNLOADED);
                ContentFurnitureInstance record = records.remove(id);
                if (record != null) unindex(record);
                interrupted.remove(id);
            }
        }
        cached.remove(chunk);
        entitiesAway.remove(chunk);
        reconciliation.dropped(chunk);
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

    private void put(ContentFurnitureInstance record) {
        ContentFurnitureInstance previous = records.put(record.instanceId(), record);
        if (previous != null) unindex(previous);
        for (BlockPosition cell : record.cells()) occupants.put(cell, record.instanceId());
        for (UUID entity : record.entities()) owners.put(entity, record.instanceId());
        byChunk.computeIfAbsent(record.chunk(), ignored -> new HashSet<>()).add(record.instanceId());
    }

    private void unindex(ContentFurnitureInstance record) {
        for (BlockPosition cell : record.cells()) occupants.remove(cell, record.instanceId());
        for (UUID entity : record.entities()) owners.remove(entity, record.instanceId());
    }

    /** The record leaves memory; its cells stay taken until the snapshot queued next (always right after) lands. */
    private void forget(ContentFurnitureInstance record) {
        records.remove(record.instanceId());
        unindex(record);
        interrupted.remove(record.instanceId());
        usable.remove(record.instanceId());
        reconciliation.forget(record.instanceId());
        ContentBlockInstance.Chunk chunk = record.chunk();
        Map<BlockPosition, Long> leaving = clearing.computeIfAbsent(chunk, ignored -> new HashMap<>());
        for (BlockPosition cell : record.cells()) leaving.putIfAbsent(cell, queued.getOrDefault(chunk, 0L) + 1);
        Set<UUID> ids = byChunk.get(chunk);
        if (ids != null && ids.remove(record.instanceId()) && ids.isEmpty()) byChunk.remove(chunk);
    }

    /** Queues the chunk's records as its snapshot; {@code then} runs on a later tick once it (or a newer one) lands or fails. */
    private void persist(ContentBlockInstance.Chunk chunk, Consumer<Throwable> then) {
        long number = queued.merge(chunk, 1L, Long::sum);
        inFlight.merge(chunk, 1, Integer::sum);
        whenDone(journal.write(chunk, snapshot(chunk)), (ignored, error) -> {
            inFlight.computeIfPresent(chunk, (key, count) -> count == 1 ? null : count - 1);
            if (error == null) landed(chunk, number);
            else failed(chunk);
            try {
                then.accept(error);
            } catch (RuntimeException failure) {
                logger.log(Level.WARNING, "Furniture work after a journal write of chunk " + chunk + " failed", failure);
            }
            if (error == null && !byChunk.containsKey(chunk) && evictable(chunk)) indexed.remove(chunk);
            if (state != State.CLOSED) evictIfUnloaded(chunk);
        });
    }

    private void landed(ContentBlockInstance.Chunk chunk, long number) {
        Map<BlockPosition, Long> leaving = clearing.get(chunk);
        if (leaving != null) {
            leaving.values().removeIf(first -> first <= number);
            if (leaving.isEmpty()) clearing.remove(chunk);
        }
        if (unsaved.remove(chunk)) logger.info("Furniture records of chunk " + chunk + " are saved again");
        Registration retry = retries.remove(chunk);
        if (retry != null) retry.close();
        retryAttempts.remove(chunk);
    }

    /** Its newest records exist only in memory: never evicted, placement into it refused, written again on a timer. */
    private void failed(ContentBlockInstance.Chunk chunk) {
        unsaved.add(chunk);
        if (state == State.CLOSED || retries.containsKey(chunk)) return;
        int attempt = retryAttempts.merge(chunk, 1, Integer::sum);
        long delay = Math.min(ContentBlockRuntime.MAX_RETRY_TICKS, ContentBlockRuntime.RETRY_TICKS << Math.min(attempt - 1, 6));
        retries.put(chunk, later(delay, () -> {
            retries.remove(chunk);
            if (state == State.READY && unsaved.contains(chunk)) persist(chunk, ignored -> {});
        }));
    }

    private List<ContentFurnitureInstance> snapshot(ContentBlockInstance.Chunk chunk) {
        Set<UUID> ids = byChunk.getOrDefault(chunk, Set.of());
        return ids.stream().map(records::get).filter(Objects::nonNull).toList();
    }

    /** Stops: reservations that never reached the world are released and queued removals dropped; the caller drains. */
    void close() {
        if (state == State.CLOSED) return;
        // Extensions first: nothing is admitted or delivered while the rest stops.
        interactions.close();
        events.close();
        // Open containers close, saved, before the container store drains (and before a put-down teleport could close them);
        // seated players are put down before the server can save them riding a seat.
        storage.close();
        seats.close();
        bedRequests.close();
        beds.close();
        states.close();
        for (UUID id : List.copyOf(usable)) leave(id, Closure.STOPPED);
        reconciliation.close();
        for (Operation operation : List.copyOf(operations.values())) if (!operation.settled) release(operation, Resolution.STALE);
        committable.clear();
        requested.clear();
        requests.clear();
        if (state == State.READY) for (ContentBlockInstance.Chunk chunk : List.copyOf(unsaved)) persist(chunk, ignored -> {});
        retries.values().forEach(Registration::close);
        retries.clear();
        state = State.CLOSED;
    }

    Health health() {
        String label = switch (state) {
            case STARTING -> "starting";
            case READY -> unsaved.isEmpty() ? "ready" : "failing";
            case FAILED -> "failed to start";
            case CLOSED -> "closed";
        };
        int retired = 0;
        for (ContentFurnitureInstance record : records.values()) if (retired(record)) retired++;
        return new Health(label, records.size(), pendingOperations(), unsaved.size(), interrupted.size(), quarantined.size(),
            suspended().size(), reconciliation.conflictCount(), retired);
    }

    /** Committed instances waiting for their entities: not usable, not conflicted, their chunk's entities not loaded. */
    private List<ContentFurnitureInstance> suspended() {
        List<ContentFurnitureInstance> found = new ArrayList<>();
        for (ContentFurnitureInstance record : records.values()) {
            UUID id = record.instanceId();
            if (record.status() == ContentFurnitureInstance.Status.COMMITTED && !usable.contains(id) && !reconciliation.conflicted(id)
                && !entitiesIn(record.chunk())) found.add(record);
        }
        return found;
    }

    Report report() {
        Map<String, String> suspended = new TreeMap<>();
        for (ContentFurnitureInstance record : suspended()) suspended.put(describe(record.anchor()), record.itemKey());
        Map<String, String> conflicted = new LinkedHashMap<>();
        for (var conflict : reconciliation.conflicts()) {
            conflicted.put(describe(conflict.anchor()), conflict.reason().label + " (" + conflict.itemKey() + "), found "
                + conflict.observed());
        }
        Map<String, String> interruptedLines = new TreeMap<>();
        interrupted.forEach((id, what) -> {
            ContentFurnitureInstance record = records.get(id);
            interruptedLines.put(record == null ? id.toString() : describe(record.anchor()), what);
        });
        Map<String, String> chunks = new TreeMap<>();
        quarantined.forEach((chunk, reason) -> chunks.put(describe(chunk), reason + "; its barriers stay guarded"));
        Map<String, String> diagnostics = journal.diagnostics();
        Map<String, String> failing = new TreeMap<>();
        for (ContentBlockInstance.Chunk chunk : unsaved) {
            failing.put(describe(chunk), diagnostics.getOrDefault(chunk.worldId() + "/" + chunk.x() + "_" + chunk.z(), "write failed"));
        }
        Map<String, String> kept = new TreeMap<>();
        for (ContentFurnitureInstance record : records.values()) {
            switch (storage.condition(record.instanceId())) {
                case QUARANTINED -> kept.put(describe(record.anchor()), "container quarantined; its contents are kept as evidence");
                case FAILING -> kept.put(describe(record.anchor()), "container not saving; its contents are kept in memory");
                default -> { }
            }
        }
        Map<String, String> retired = new TreeMap<>();
        int waiting = 0;
        boolean decided = blocks.decided();
        for (ContentFurnitureInstance record : records.values()) {
            String reason = retirement(record);
            if (reason == null) continue;
            if (decided) retired.put(describe(record.anchor()), reason + " (" + record.itemKey() + ")");
            else waiting++;
        }
        return new Report(health(), shared(), reconciliation.reconciling(), reconciliation.reports(), suspended, conflicted,
            interruptedLines, chunks, failing, storage.open(), storage.reserved(), kept, retired, waiting);
    }

    /** Hands a result to the server thread, never inside the stack that attached it (an instant one waits a tick). */
    <T> void whenDone(CompletableFuture<T> future, BiConsumer<T, Throwable> then) {
        long cause = budget.window();
        AtomicBoolean attaching = new AtomicBoolean(true);
        future.whenComplete((value, error) -> {
            Runnable task = () -> {
                budget.caused(cause);
                then.accept(value, error);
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
            logger.log(Level.WARNING, "Furniture work could not return to the server thread", rejected);
        }
    }

    private Registration later(long ticks, Runnable task) {
        try {
            return main.later(ticks, task);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Furniture work could not be scheduled on the server thread", rejected);
            return () -> {};
        }
    }

    private boolean sameItem(ItemStack stack, Operation operation) {
        return stack != null && !stack.getType().isAir() && stack.getAmount() >= 1 && stack.isSimilar(operation.snapshot)
            && operation.instance.itemKey().equals(content.itemKey(stack));
    }

    private static ItemStack slotStack(Player player, Operation operation) {
        return operation.hand == EquipmentSlot.HAND ? player.getInventory().getItem(operation.slot)
            : player.getInventory().getItemInOffHand();
    }

    private static List<BlockPosition> positions(BlockPosition anchor, List<ContentFurnitureProfile.Cell> offsets) {
        List<BlockPosition> positions = new ArrayList<>(offsets.size());
        for (ContentFurnitureProfile.Cell cell : offsets) {
            positions.add(new BlockPosition(anchor.worldId(), anchor.x() + cell.x(), anchor.y() + cell.y(), anchor.z() + cell.z()));
        }
        return List.copyOf(positions);
    }

    private static List<Block> blocksAt(World world, List<BlockPosition> positions) {
        List<Block> cells = new ArrayList<>(positions.size());
        for (BlockPosition at : positions) cells.add(block(world, at));
        return cells;
    }

    private static Location center(World world, BlockPosition position) {
        return new Location(world, position.x() + 0.5, position.y() + 0.5, position.z() + 0.5);
    }

    private static boolean loaded(ContentBlockInstance.Chunk chunk) {
        World world = Bukkit.getWorld(chunk.worldId());
        return world != null && world.isChunkLoaded(chunk.x(), chunk.z());
    }

    private static boolean loadedAt(World world, BlockPosition position) {
        return world.isChunkLoaded(position.x() >> 4, position.z() >> 4);
    }

    static Block block(World world, BlockPosition position) {
        return world.getBlockAt(position.x(), position.y(), position.z());
    }

    static String describe(BlockPosition position) {
        World world = Bukkit.getWorld(position.worldId());
        return (world == null ? position.worldId().toString() : world.getName()) + " " + position.x() + " " + position.y() + " "
            + position.z();
    }

    private static String describe(ContentBlockInstance.Chunk chunk) {
        World world = Bukkit.getWorld(chunk.worldId());
        return (world == null ? chunk.worldId().toString() : world.getName()) + " chunk " + chunk.x() + " " + chunk.z();
    }

    private static String message(Throwable failure) {
        Throwable cause = failure instanceof CompletionException && failure.getCause() != null ? failure.getCause() : failure;
        return cause.getMessage() == null ? cause.getClass().getSimpleName() : cause.getMessage();
    }
}
