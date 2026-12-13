package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.EnumSet;
import java.util.Objects;
import java.util.UUID;

/**
 * Convert a fixed amount of the player's experience into vanilla experience bottles, guarded by the
 * admitted source of the bottling Item. Experience is counted in points, never levels. Experience and
 * room are checked immediately before the one server-thread commit; a refusal changes nothing.
 */
public interface ItemExperienceContract extends AtMostOnceModuleContract {
    String VERSION = "2.0.0";
    Capability<ItemExperienceContract> CAPABILITY = new Capability<>("theatron:item-experience", ItemExperienceContract.class);
    /** Vanilla's mean bottle yield. No conversion may mint more experience than it takes. */
    int POINTS_PER_BOTTLE = 7;

    /** {@code durability} is charged to the observed stack through the native damage path, only when applied. */
    record Request(UUID playerId, RuntimeResourceReference item, UUID sourceId, int experience, int bottles, int durability)
        implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(sourceId, "sourceId");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
            if (experience < 1 || experience > 100_000) throw new IllegalArgumentException("Experience cost must be 1–100,000 points");
            if (bottles < 1 || bottles > 64) throw new IllegalArgumentException("Bottle output must be 1–64");
            if ((long) bottles * POINTS_PER_BOTTLE > experience)
                throw new IllegalArgumentException("Bottles may not yield more experience than they cost");
            if (durability < 0 || durability > 1024) throw new IllegalArgumentException("Durability cost must be 0–1,024");
        }
    }

    /**
     * APPLIED debited the experience, granted the bottles and paid any durability cost. INSUFFICIENT_RESOURCE
     * is too little experience; NO_ELIGIBLE_TARGET an inventory without room for every bottle, the grant's
     * recipient being full as a heal's is at full health; STALE a source that has moved, been replaced or
     * expired, or a player who is offline or dead; DENIED a rule refusing the use outright — a program that
     * no longer owns the source, a live duplicate of a stateful instance, a source with no physical stack,
     * or a durability cost on a stack without durability. None of those passes by retrying, so none is
     * reported as a resource shortfall. {@code detail} says which. Every refusal changes nothing.
     */
    record Bottled(AbilityOutcome outcome, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED,
            AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE, AbilityOutcome.DENIED);
        public Bottled {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("Bottling cannot report " + outcome.code());
            if (detail.length() > 256) throw new IllegalArgumentException("Bottling detail exceeds 256 characters");
        }
    }

    EffectOperation<Bottled> bottle(Request request);
}
