package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.CustomBlockEventsContract;
import com.apeyron.theatron.api.world.BlockPosition;

import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * One cell a custom block owns: its world and position, its instance's root (the same cell for a single-cell block), the Item and
 * profile revision it was placed under, its state and state revision, the native state it was placed as (its fingerprint), its
 * status and, on the root only, the light cells it owns. Local only: portable Definitions never hold a world or a position.
 */
record ContentBlockInstance(
    UUID instanceId,
    BlockPosition position,
    BlockPosition root,
    String itemKey,
    String profileRevision,
    long stateRevision,
    String fingerprint,
    Status status,
    Optional<String> state,
    Light light
) {
    /** Pending before a placement changes the world, removing once a break is accepted, changing before a state change; each
     * committed after (or gone). A pending, removing or changing record found at start was interrupted: evidence, never replayed. */
    enum Status { PENDING, COMMITTED, REMOVING, CHANGING }

    /** Light cells an instance placed around itself: at most six face neighbours in its chunk, listed on its root only. */
    record Light(int level, List<BlockPosition> cells) {
        static final int MAX_CELLS = 6;
        static final Light NONE = new Light(0, List.of());

        Light {
            if (level < 0 || level > 15) throw new IllegalArgumentException("A light level is between 0 and 15");
            cells = List.copyOf(cells);
            if (cells.size() > MAX_CELLS || new HashSet<>(cells).size() != cells.size())
                throw new IllegalArgumentException("At most " + MAX_CELLS + " distinct light cells");
        }

        static Light of(int level, List<BlockPosition> cells) { return cells.isEmpty() ? NONE : new Light(level, cells); }

        boolean isEmpty() { return cells.isEmpty(); }
    }

    ContentBlockInstance {
        Objects.requireNonNull(instanceId, "instanceId");
        Objects.requireNonNull(position, "position");
        Objects.requireNonNull(root, "root");
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(light, "light");
        if (!root.worldId().equals(position.worldId())) throw new IllegalArgumentException("A root lies in its instance's world");
        // An instance's cells share one journal file, so no footprint may cross a chunk (a door is a column).
        if (!Chunk.of(root).equals(Chunk.of(position))) throw new IllegalArgumentException("A root lies in its instance's chunk");
        if (itemKey == null || itemKey.isBlank() || itemKey.length() > 256) throw new IllegalArgumentException("Invalid Item key");
        if (profileRevision == null || !profileRevision.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("Invalid profile revision");
        if (stateRevision < 0) throw new IllegalArgumentException("Invalid state revision");
        if (fingerprint == null || fingerprint.isBlank() || fingerprint.length() > 1_024)
            throw new IllegalArgumentException("Invalid physical fingerprint");
        if (state.isPresent() && !CustomBlockEventsContract.STATE_ID.matcher(state.get()).matches())
            throw new IllegalArgumentException("Invalid state id");
        // The instance's light is listed once, on its root's record, each cell a face neighbour in the record's chunk.
        if (!light.isEmpty() && !position.equals(root)) throw new IllegalArgumentException("Only an instance's root record lists its light");
        List<BlockPosition> own = light.isEmpty() ? List.of() : ContentBlockDoorSlabShapes.cells(position, root, fingerprint);
        for (BlockPosition cell : light.cells()) {
            boolean beside = false;
            for (BlockPosition part : own) {
                beside |= Math.abs(cell.x() - part.x()) + Math.abs(cell.y() - part.y()) + Math.abs(cell.z() - part.z()) == 1;
            }
            if (!cell.worldId().equals(position.worldId()) || own.contains(cell) || !beside || !Chunk.of(cell).equals(Chunk.of(position)))
                throw new IllegalArgumentException("A light cell is a face neighbour of its instance, in its chunk");
        }
    }

    /** A record of a profile without states and without light. */
    ContentBlockInstance(UUID instanceId, BlockPosition position, BlockPosition root, String itemKey, String profileRevision,
                         long stateRevision, String fingerprint, Status status) {
        this(instanceId, position, root, itemKey, profileRevision, stateRevision, fingerprint, status, Optional.empty(), Light.NONE);
    }

    ContentBlockInstance committed() {
        return new ContentBlockInstance(instanceId, position, root, itemKey, profileRevision, stateRevision, fingerprint,
            Status.COMMITTED, state, light);
    }

    /** Committed as actually placed: a stair's connections, read again at the commit, may differ from the reservation's. */
    ContentBlockInstance committed(String placed) {
        return new ContentBlockInstance(instanceId, position, root, itemKey, profileRevision, stateRevision, placed,
            Status.COMMITTED, state, light);
    }

    ContentBlockInstance removing() {
        return new ContentBlockInstance(instanceId, position, root, itemKey, profileRevision, stateRevision, fingerprint,
            Status.REMOVING, state, light);
    }

    /** A state change recorded before it touches the world: every cell its light may occupy once it lands. */
    ContentBlockInstance changing(Light intent) {
        return new ContentBlockInstance(instanceId, position, root, itemKey, profileRevision, stateRevision, fingerprint,
            Status.CHANGING, state, intent);
    }

    /** A committed state change: the new state, the next revision, the native state now placed and the light now owned. */
    ContentBlockInstance changed(String newState, String placed, Light owned) {
        return new ContentBlockInstance(instanceId, position, root, itemKey, profileRevision, stateRevision + 1, placed,
            Status.COMMITTED, Optional.of(newState), owned);
    }

    /** The same record owning other light cells (a placement's, or cells released or retired). */
    ContentBlockInstance withLight(Light owned) {
        return new ContentBlockInstance(instanceId, position, root, itemKey, profileRevision, stateRevision, fingerprint, status,
            state, owned);
    }

    Chunk chunk() { return Chunk.of(position); }

    /** A world chunk: the unit records are stored, loaded and evicted by. */
    record Chunk(UUID worldId, int x, int z) {
        Chunk { Objects.requireNonNull(worldId, "worldId"); }

        static Chunk of(BlockPosition position) {
            return new Chunk(position.worldId(), position.x() >> 4, position.z() >> 4);
        }
    }
}
