package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;

import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/** Detached Item reads. No inventory mutation, initialization or I/O. */
public interface ItemReadContract extends ReadOnlyModuleContract {
    String VERSION = "2.0.0";
    String ITEM_KIND = "theatron:item";
    Capability<ItemReadContract> CAPABILITY = new Capability<>("theatron:item-queries", ItemReadContract.class);

    /** Empty for offline players, empty hands, ordinary items and retired Item keys. */
    Optional<Snapshot> read(UUID playerId, Hand hand);

    /** Missing/expired named deadline is ready. Unavailable player or Item throws, never returns ready. */
    boolean cooldownReady(ItemCooldownKey key);

    enum Hand { MAIN, OFF }

    record Snapshot(RuntimeResourceReference item, String material, int amount, String deploymentId) {
        public Snapshot {
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(material, "material");
            Objects.requireNonNull(deploymentId, "deploymentId");
            if (!ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Item reference required");
            if (!material.matches("minecraft:[a-z0-9_]+") || amount < 1 || amount > 99 || deploymentId.isBlank())
                throw new IllegalArgumentException("Invalid Item snapshot");
        }
    }
}
