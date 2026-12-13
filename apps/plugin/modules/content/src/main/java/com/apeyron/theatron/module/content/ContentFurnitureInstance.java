package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.FurnitureEventsContract;
import com.apeyron.theatron.api.world.BlockPosition;

import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * One furniture instance's authoritative local record: its id, Item and profile revision, its anchor and orientation (eighths
 * of a turn), its state and state revision, the entities it owns (exact UUIDs), the cells it occupies and which of those
 * physically block as owned native cells, and its status. Every cell lies in the anchor's chunk, so one journal file holds the
 * whole instance. Local only: portable Definitions never hold a world, a position or an entity id. {@code state}: the initial
 * state at placement, then each transition's destination (one revision each); none if its profile had no states then.
 */
record ContentFurnitureInstance(
    UUID instanceId,
    String itemKey,
    BlockPosition anchor,
    int orientation,
    String profileRevision,
    long stateRevision,
    List<UUID> entities,
    List<BlockPosition> cells,
    List<BlockPosition> blocking,
    Status status,
    Optional<String> state
) {
    /** Pending before its group exists, committed once it stands, removing once a removal is accepted. A pending or removing
     * record found at load was interrupted: kept and guarded as evidence, never replayed. */
    enum Status { PENDING, COMMITTED, REMOVING }

    ContentFurnitureInstance {
        Objects.requireNonNull(instanceId, "instanceId");
        Objects.requireNonNull(anchor, "anchor");
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(state, "state");
        if (itemKey == null || itemKey.isBlank() || itemKey.length() > 256) throw new IllegalArgumentException("Invalid Item key");
        if (orientation < 0 || orientation > 7) throw new IllegalArgumentException("An orientation is 0 to 7 eighths of a turn");
        if (profileRevision == null || !profileRevision.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("Invalid profile revision");
        if (stateRevision < 0) throw new IllegalArgumentException("Invalid state revision");
        if (state.isPresent() && !FurnitureEventsContract.STATE_KEY.matcher(state.get()).matches())
            throw new IllegalArgumentException("Invalid furniture state key");
        entities = List.copyOf(entities);
        cells = List.copyOf(cells);
        blocking = List.copyOf(blocking);
        if (new HashSet<>(entities).size() != entities.size() || entities.size() > ContentFurnitureProfile.MAX_HELPERS)
            throw new IllegalArgumentException("At most " + ContentFurnitureProfile.MAX_HELPERS + " distinct owned entities");
        // A pending placement has spawned nothing yet; anything later owns at least its display.
        if ((status == Status.PENDING) != entities.isEmpty())
            throw new IllegalArgumentException("Only a pending instance owns no entity");
        Set<BlockPosition> occupied = new HashSet<>(cells);
        if (cells.isEmpty() || occupied.size() != cells.size() || cells.size() > ContentFurnitureProfile.MAX_CELLS
            || !occupied.contains(anchor)) throw new IllegalArgumentException("An instance occupies its anchor and at most 64 distinct cells");
        ContentBlockInstance.Chunk chunk = ContentBlockInstance.Chunk.of(anchor);
        for (BlockPosition cell : cells) {
            if (!ContentBlockInstance.Chunk.of(cell).equals(chunk)) throw new IllegalArgumentException("Every cell lies in the anchor's chunk");
        }
        if (new HashSet<>(blocking).size() != blocking.size() || !occupied.containsAll(blocking))
            throw new IllegalArgumentException("Blocking cells are distinct occupied cells");
    }

    /** A record without a state: its profile had none when it was placed. */
    ContentFurnitureInstance(UUID instanceId, String itemKey, BlockPosition anchor, int orientation, String profileRevision,
                             long stateRevision, List<UUID> entities, List<BlockPosition> cells, List<BlockPosition> blocking,
                             Status status) {
        this(instanceId, itemKey, anchor, orientation, profileRevision, stateRevision, entities, cells, blocking, status,
            Optional.empty());
    }

    ContentBlockInstance.Chunk chunk() { return ContentBlockInstance.Chunk.of(anchor); }

    /** The group stood: the entities it spawned, committed. */
    ContentFurnitureInstance committed(List<UUID> spawned) {
        return new ContentFurnitureInstance(instanceId, itemKey, anchor, orientation, profileRevision, stateRevision, spawned, cells,
            blocking, Status.COMMITTED, state);
    }

    ContentFurnitureInstance removing() {
        return new ContentFurnitureInstance(instanceId, itemKey, anchor, orientation, profileRevision, stateRevision, entities, cells,
            blocking, Status.REMOVING, state);
    }

    /** A transition entered {@code next}: the next state revision. */
    ContentFurnitureInstance changed(String next) {
        return new ContentFurnitureInstance(instanceId, itemKey, anchor, orientation, profileRevision, stateRevision + 1, entities,
            cells, blocking, status, Optional.of(next));
    }
}
