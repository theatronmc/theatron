package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.runtime.RuntimeContractConstraints;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import java.util.Objects;
import java.util.UUID;

/** Transient named cooldown identity, shared across bindings of the same Item. */
public record ItemCooldownKey(UUID playerId, RuntimeResourceReference item, String name) {
    public ItemCooldownKey {
        Objects.requireNonNull(playerId, "playerId");
        Objects.requireNonNull(item, "item");
        Objects.requireNonNull(name, "name");
        if (!ItemReadContract.ITEM_KIND.equals(item.kind()) || name.length() > 128)
            throw new IllegalArgumentException("A typed Item and bounded cooldown name are required");
        RuntimeContractConstraints.requireNamespacedKey(name);
    }
}
