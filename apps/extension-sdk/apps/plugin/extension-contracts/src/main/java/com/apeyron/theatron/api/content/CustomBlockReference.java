package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;

import java.util.Objects;
import java.util.UUID;

/**
 * One placed custom block (a {@code theatron:block} instance) as Extensions see it: the cell, the root cell of its instance (the
 * same cell for a single-cell block), the Custom Item it was placed as and its state revision. Immutable values only: no Bukkit
 * block, world, player or Content record escapes. The world is the position's; a root always lies in it.
 */
public record CustomBlockReference(BlockPosition position, BlockPosition root, RuntimeResourceReference item, long stateRevision) {
    public CustomBlockReference {
        Objects.requireNonNull(position, "position");
        Objects.requireNonNull(root, "root");
        Objects.requireNonNull(item, "item");
        if (!root.worldId().equals(position.worldId())) throw new IllegalArgumentException("A root lies in its block's world");
        if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Item reference required");
        if (stateRevision < 0) throw new IllegalArgumentException("A state revision is never negative");
    }

    public UUID worldId() { return position.worldId(); }
}
