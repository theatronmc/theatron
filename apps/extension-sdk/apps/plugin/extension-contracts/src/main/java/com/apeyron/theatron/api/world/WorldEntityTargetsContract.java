package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * World-owned target selection for shaped abilities (Sprint 133), read-only. It is the same selection
 * {@link WorldEntityStrikesContract} damages, so a program can ask whether an ability would find
 * anyone before it pays for it. Loaded entities only, no chunk loading, no mutation, no events.
 */
public interface WorldEntityTargetsContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<WorldEntityTargetsContract> CAPABILITY = new Capability<>("theatron:entity-targets", WorldEntityTargetsContract.class);
    /** Most targets one selection or strike may name. */
    int MAX_TARGETS = 16;

    record Selection(UUID playerId, EntityTargetShape shape, int maxTargets) {
        public Selection {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(shape, "shape");
            if (maxTargets < 1 || maxTargets > MAX_TARGETS)
                throw new IllegalArgumentException("Target cap must be between 1 and " + MAX_TARGETS);
        }
    }

    /**
     * Eligible living targets, nearest first (ties by UUID), at most {@code maxTargets}: loaded, alive,
     * damageable, not the player, not the player's own tamed animals, mount or passengers, not armour
     * stands, and in line of sight from the player's eye. Empty for an unavailable player. Server thread.
     */
    List<UUID> select(Selection selection);
}
