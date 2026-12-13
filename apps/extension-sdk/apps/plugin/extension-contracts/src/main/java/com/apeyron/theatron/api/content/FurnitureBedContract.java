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
import java.util.OptionalInt;
import java.util.UUID;

/**
 * Lay a player on a bed of a placed furniture instance, at most once per request: the twin of {@link FurnitureSeatContract}. A
 * request is first the same admission a click gets ({@link FurnitureInteractionContract}: a usable instance, reach, access and
 * protection through a real preflight); then one of the profile's beds (the one named, or the free one nearest the player) is
 * taken and the player lies down on its cell, their head toward the bed's facing, through the same path a click takes. One player
 * per bed and one bed (or seat) per player. A bed is released when its player leaves it ("Leave Bed"), is damaged, dies, teleports
 * or changes world, logs out, when the instance is removed, unloaded, conflicted, retired or republished without that bed, when
 * the morning comes (a night skip) and when Content stops. Occupancy is never saved: after a restart every bed is free.
 */
public interface FurnitureBedContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<FurnitureBedContract> CAPABILITY = new Capability<>("theatron:furniture-beds", FurnitureBedContract.class);
    /** Beds one furniture profile may declare. */
    int MAX_BEDS = 4;

    /** {@code bed}: an index into the profile's beds; empty asks for the free bed nearest the player. */
    record Request(UUID playerId, UUID instanceId, RuntimeResourceReference item, OptionalInt bed) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(instanceId, "instanceId");
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(bed, "bed");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
            if (bed.isPresent() && (bed.getAsInt() < 0 || bed.getAsInt() >= MAX_BEDS))
                throw new IllegalArgumentException("A bed index is 0 to " + (MAX_BEDS - 1));
        }
    }

    /**
     * APPLIED: the player lies on the named bed of the instance, through the named interaction. NO_ELIGIBLE_TARGET: no usable
     * instance with that id and Item, no beds, no such bed, or a profile changed since the instance was placed. DENIED: admission
     * refused (a spectator, out of reach, an access condition unmet, protection), the bed or every bed taken, the player already
     * holding another bed or a seat, or beds cannot be shown on this server. STALE: the player or the instance changed before the
     * player lay down. CANCELLED: Content stopped. FAILED: the server threw. Every outcome but APPLIED laid no one down.
     */
    record Rested(AbilityOutcome outcome, Optional<FurnitureReference> furniture, OptionalInt bed, Optional<UUID> interactionId,
                  String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.DENIED, AbilityOutcome.STALE, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED);

        public Rested {
            Objects.requireNonNull(outcome, "outcome");
            Objects.requireNonNull(furniture, "furniture");
            Objects.requireNonNull(bed, "bed");
            Objects.requireNonNull(interactionId, "interactionId");
            Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A bed request cannot report " + outcome.code());
            boolean applied = outcome == AbilityOutcome.APPLIED;
            if (applied != furniture.isPresent() || applied != bed.isPresent() || applied != interactionId.isPresent())
                throw new IllegalArgumentException("Exactly a player lying down names the furniture, the bed and the interaction");
            if (bed.isPresent() && (bed.getAsInt() < 0 || bed.getAsInt() >= MAX_BEDS))
                throw new IllegalArgumentException("A bed index is 0 to " + (MAX_BEDS - 1));
            if (detail.length() > 256) throw new IllegalArgumentException("Bed detail exceeds 256 characters");
        }

        public static Rested refused(AbilityOutcome outcome, String detail) {
            return new Rested(outcome, Optional.empty(), OptionalInt.empty(), Optional.empty(), detail);
        }
    }

    EffectOperation<Rested> request(Request request);
}
