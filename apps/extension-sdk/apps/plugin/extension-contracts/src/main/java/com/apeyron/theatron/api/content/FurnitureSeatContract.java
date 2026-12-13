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
 * Seat a player on a placed furniture instance, at most once per request. A request is first the same admission a click gets
 * ({@link FurnitureInteractionContract}: a usable instance, reach, access and protection through a real preflight); then one of
 * the profile's seats is reserved for the player (the one named, or the free one nearest the player), and on a later server tick
 * the player mounts it through a real {@code EntityMountEvent}, which protection (a region's ride rule, for one) may refuse.
 * One player per seat and one seat per player; a refused or failed mount releases the reservation. A seat is released when its
 * player dismounts, dies, logs out, teleports or changes world, when the instance is removed, unloaded, conflicted or its profile
 * retired, and when Content stops. Occupancy is never saved: after a restart every seat is free.
 */
public interface FurnitureSeatContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<FurnitureSeatContract> CAPABILITY = new Capability<>("theatron:furniture-seats", FurnitureSeatContract.class);
    /** Seats one furniture profile may declare. */
    int MAX_SEATS = 8;

    /** {@code seat}: an index into the profile's seats; empty asks for the free seat nearest the player. */
    record Request(UUID playerId, UUID instanceId, RuntimeResourceReference item, OptionalInt seat) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(instanceId, "instanceId");
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(seat, "seat");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
            if (seat.isPresent() && (seat.getAsInt() < 0 || seat.getAsInt() >= MAX_SEATS))
                throw new IllegalArgumentException("A seat index is 0 to " + (MAX_SEATS - 1));
        }
    }

    /**
     * APPLIED: the player sits on the named seat of the instance, through the named interaction. NO_ELIGIBLE_TARGET: no usable
     * instance with that id and Item, no seats, no such seat, or a profile changed since the instance was placed. DENIED:
     * admission refused (a spectator, out of reach, an access condition unmet, protection), the seat or every seat taken, the
     * player already holding another seat, or the mount refused. STALE: the player or the instance changed before the mount.
     * CANCELLED: Content stopped. FAILED: the server threw, or the mount did not hold. Every outcome but APPLIED seated no one.
     */
    record Seated(AbilityOutcome outcome, Optional<FurnitureReference> furniture, OptionalInt seat, Optional<UUID> interactionId,
                  String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.DENIED, AbilityOutcome.STALE, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED);

        public Seated {
            Objects.requireNonNull(outcome, "outcome");
            Objects.requireNonNull(furniture, "furniture");
            Objects.requireNonNull(seat, "seat");
            Objects.requireNonNull(interactionId, "interactionId");
            Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A seat request cannot report " + outcome.code());
            boolean applied = outcome == AbilityOutcome.APPLIED;
            if (applied != furniture.isPresent() || applied != seat.isPresent() || applied != interactionId.isPresent())
                throw new IllegalArgumentException("Exactly a seated player names the furniture, the seat and the interaction");
            if (seat.isPresent() && (seat.getAsInt() < 0 || seat.getAsInt() >= MAX_SEATS))
                throw new IllegalArgumentException("A seat index is 0 to " + (MAX_SEATS - 1));
            if (detail.length() > 256) throw new IllegalArgumentException("Seat detail exceeds 256 characters");
        }

        public static Seated refused(AbilityOutcome outcome, String detail) {
            return new Seated(outcome, Optional.empty(), OptionalInt.empty(), Optional.empty(), detail);
        }
    }

    EffectOperation<Seated> request(Request request);
}
