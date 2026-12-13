package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;

import java.util.EnumSet;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Admit one interaction of a player with a placed furniture instance, at most once per request: the same admission a click gets.
 * The instance must be usable and still the Item's furniture; the player online, in its world, not a spectator and within reach
 * of it; the profile's access conditions (a permission, a region) are the player's own; and protection is asked first, with a
 * real {@code PlayerInteractEntityEvent} on one of its hitboxes as the player through Content’s interaction preflight. Only then is
 * the interaction admitted and {@code theatron:furniture-events} delivers one {@code INTERACTED} with origin {@code REQUEST}.
 * Nothing else runs: the operation neither changes the instance nor starts a program of its own.
 */
public interface FurnitureInteractionContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<FurnitureInteractionContract> CAPABILITY =
        new Capability<>("theatron:furniture-interactions", FurnitureInteractionContract.class);

    record Request(UUID playerId, UUID instanceId, RuntimeResourceReference item) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(instanceId, "instanceId");
            Objects.requireNonNull(item, "item");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
        }
    }

    /**
     * APPLIED names the instance and the admitted interaction. NO_ELIGIBLE_TARGET: no usable instance with that id and Item (none,
     * pending, being removed, suspended, conflicted, quarantined, not loaded, or its Item no longer furniture). DENIED: a
     * spectator, out of reach, an access condition unmet, or protection refused. STALE: the player is offline, dead or in another
     * world. CANCELLED: Content stopped. FAILED: the server threw. Every outcome but APPLIED admitted nothing.
     */
    record Admitted(AbilityOutcome outcome, Optional<FurnitureReference> furniture, Optional<UUID> interactionId, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.DENIED, AbilityOutcome.STALE, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED);

        public Admitted {
            Objects.requireNonNull(outcome, "outcome");
            Objects.requireNonNull(furniture, "furniture");
            Objects.requireNonNull(interactionId, "interactionId");
            Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("An interaction cannot report " + outcome.code());
            boolean applied = outcome == AbilityOutcome.APPLIED;
            if (applied != furniture.isPresent() || applied != interactionId.isPresent())
                throw new IllegalArgumentException("Exactly an admitted interaction names its furniture and interaction");
            if (detail.length() > 256) throw new IllegalArgumentException("Interaction detail exceeds 256 characters");
        }

        public static Admitted refused(AbilityOutcome outcome, String detail) {
            return new Admitted(outcome, Optional.empty(), Optional.empty(), detail);
        }
    }

    EffectOperation<Admitted> admit(Request request);
}
