package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;

import java.util.Optional;
import java.util.UUID;

/**
 * Detached reads of placed furniture. Server thread only; never loads a chunk, never waits for disk, never opens an interaction,
 * seat or storage session and never changes anything. Empty unless the instance is usable: committed, its chunk's records and
 * entities loaded and found matching the world, and its Item still a furniture profile in the active plan. A pending placement,
 * a removal under way, a suspended, conflicted or quarantined instance and a chunk not loaded all read as empty.
 */
public interface FurnitureReadContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<FurnitureReadContract> CAPABILITY = new Capability<>("theatron:furniture-queries", FurnitureReadContract.class);

    Optional<FurnitureReference> byInstance(UUID instanceId);

    /** The instance occupying this cell: any cell of its footprint, blocking or not. */
    Optional<FurnitureReference> at(BlockPosition position);
}
