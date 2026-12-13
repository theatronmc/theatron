package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.world.BlockPosition;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;

import java.util.Optional;

/**
 * Detached reads of placed custom blocks. Server thread only; never loads a chunk, never waits for disk and never changes
 * anything. Empty unless the cell holds a committed instance of an Item the active plan still places as a block: a pending
 * placement, a break under way, an Item the plan no longer holds, a cell whose block is not the one placed, a chunk not loaded
 * and a cell nothing is known about yet all read as empty.
 */
public interface CustomBlockReadContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<CustomBlockReadContract> CAPABILITY =
        new Capability<>("theatron:custom-block-queries", CustomBlockReadContract.class);

    /** The custom block owning this cell. */
    Optional<CustomBlockReference> at(BlockPosition position);

    /** The custom block whose root cell this is; empty for any other cell of a multi-cell block. */
    Optional<CustomBlockReference> byRoot(BlockPosition root);
}
