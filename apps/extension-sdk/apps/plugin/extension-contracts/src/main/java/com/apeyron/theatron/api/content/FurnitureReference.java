package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;

import java.util.Objects;
import java.util.UUID;

/**
 * One placed furniture instance (a {@code theatron:furniture} profile) as Extensions see it: its instance id, its anchor cell,
 * the Custom Item it was placed as, its orientation in eighths of a turn (0 faces south) and its state revision. Immutable values
 * only: no Bukkit entity, block, world or Content record escapes.
 */
public record FurnitureReference(UUID instanceId, BlockPosition anchor, RuntimeResourceReference item, int orientation,
                                 long stateRevision) {
    public FurnitureReference {
        Objects.requireNonNull(instanceId, "instanceId");
        Objects.requireNonNull(anchor, "anchor");
        Objects.requireNonNull(item, "item");
        if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Item reference required");
        if (orientation < 0 || orientation > 7) throw new IllegalArgumentException("An orientation is 0 to 7 eighths of a turn");
        if (stateRevision < 0) throw new IllegalArgumentException("A state revision is never negative");
    }

    public UUID worldId() { return anchor.worldId(); }
}
