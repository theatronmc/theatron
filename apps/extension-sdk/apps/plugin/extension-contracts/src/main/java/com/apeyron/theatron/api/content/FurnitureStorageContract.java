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
 * Open a placed furniture instance's container for a player, at most once per request. A request is first the same admission a
 * click gets ({@link FurnitureInteractionContract}: a usable instance, reach, access and protection through a real preflight);
 * then the container is reserved for the player (one viewer at a time), its session is durably marked before anything can move,
 * and on a later server tick the view opens. The container is the instance's own, kept by Content's container store beside
 * backpacks; items move in it through {@code theatron:item-containers} against the revision {@code theatron:item-container-queries}
 * reads, exactly as in a backpack. It closes when the player closes it, leaves, dies or changes world, and when the instance is
 * removed, unloaded, conflicted, its Item's plan replaced or Content stops, always saving what it holds.
 */
public interface FurnitureStorageContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<FurnitureStorageContract> CAPABILITY = new Capability<>("theatron:furniture-storage", FurnitureStorageContract.class);
    /** Six rows of nine: the largest container one instance owns. */
    int MAX_SLOTS = 54;

    record Request(UUID playerId, UUID instanceId, RuntimeResourceReference item) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(instanceId, "instanceId");
            Objects.requireNonNull(item, "item");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
        }
    }

    /**
     * APPLIED: the view is open; it names the instance, the interaction, the view's slots and how many of them accept items (fewer
     * when the profile's capacity shrank below what the container still holds: the rows beyond it only give items back). Both are
     * whole rows of nine. NO_ELIGIBLE_TARGET: no usable instance with that id and Item, or no container (no storage in its profile
     * and nothing kept). DENIED: admission refused (a spectator, out of reach, an access condition unmet, protection), another
     * viewer holds it, the player has another container open, the instance is being removed, the container is quarantined or
     * belongs to other Content, or the view was refused. STALE: the player or the instance changed before the view opened.
     * CANCELLED: Content stopped. FAILED: the container store is not ready or not saving, or the server threw. Every outcome but
     * APPLIED opened nothing.
     */
    record Opened(AbilityOutcome outcome, Optional<FurnitureReference> furniture, Optional<UUID> interactionId, OptionalInt slots,
                  OptionalInt accepts, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.DENIED, AbilityOutcome.STALE, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED);

        public Opened {
            Objects.requireNonNull(outcome, "outcome");
            Objects.requireNonNull(furniture, "furniture");
            Objects.requireNonNull(interactionId, "interactionId");
            Objects.requireNonNull(slots, "slots");
            Objects.requireNonNull(accepts, "accepts");
            Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A storage request cannot report " + outcome.code());
            boolean applied = outcome == AbilityOutcome.APPLIED;
            if (applied != furniture.isPresent() || applied != interactionId.isPresent() || applied != slots.isPresent()
                || applied != accepts.isPresent())
                throw new IllegalArgumentException("Exactly an opened container names the furniture, the interaction and its slots");
            if (slots.isPresent()) {
                int size = slots.getAsInt();
                int open = accepts.getAsInt();
                if (size < 9 || size > MAX_SLOTS || size % 9 != 0) throw new IllegalArgumentException("A view is 1 to 6 rows of nine");
                if (open < 0 || open > size || open % 9 != 0) throw new IllegalArgumentException("Accepting slots are whole rows of the view");
            }
            if (detail.length() > 256) throw new IllegalArgumentException("Storage detail exceeds 256 characters");
        }

        public static Opened refused(AbilityOutcome outcome, String detail) {
            return new Opened(outcome, Optional.empty(), Optional.empty(), OptionalInt.empty(), OptionalInt.empty(), detail);
        }
    }

    EffectOperation<Opened> open(Request request);
}
