package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.EnumSet;
import java.util.Objects;
import java.util.OptionalDouble;
import java.util.UUID;

/**
 * Charged thrusts held by Items (Sprint 133): a charge starts from one admitted physical stack and is
 * released from another admitted interaction with the same Item in the same slot. Content owns the
 * charge, one per player, and nothing about it is written to the stack or the player. Holding costs
 * nothing; the release says how full the charge was, and the strike it pays for is World's.
 */
public interface ItemThrustContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemThrustContract> CAPABILITY = new Capability<>("theatron:item-thrusts", ItemThrustContract.class);
    /** Longest charge and longest hold, in ticks: the sprint's duration limit. */
    int MAX_TICKS = 1_200;

    /**
     * Start charging the stack {@code sourceId} observed. The charge is full after {@code chargeTicks};
     * a release below {@code minimumCharge} of that, or after {@code maximumHoldTicks}, cancels it.
     */
    record Charge(UUID playerId, RuntimeResourceReference item, UUID sourceId, int chargeTicks, double minimumCharge,
                  int maximumHoldTicks) implements EffectRequest {
        public Charge {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(sourceId, "sourceId"); Objects.requireNonNull(item, "item");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
            if (chargeTicks < 1 || maximumHoldTicks < 1 || chargeTicks > MAX_TICKS || maximumHoldTicks > MAX_TICKS)
                throw new IllegalArgumentException("Charge and hold must each be between 1 and 1,200 ticks");
            if (chargeTicks > maximumHoldTicks) throw new IllegalArgumentException("The charge must be able to fill before the hold ends");
            if (!Double.isFinite(minimumCharge) || minimumCharge < 0 || minimumCharge > 1)
                throw new IllegalArgumentException("Minimum charge must be between 0 and 1");
        }
    }

    /** Release the charge from the stack {@code sourceId} observed, which must still sit where the charge started. */
    record Release(UUID playerId, RuntimeResourceReference item, UUID sourceId) implements EffectRequest {
        public Release {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(sourceId, "sourceId"); Objects.requireNonNull(item, "item");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
        }
    }

    /**
     * APPLIED: charging. {@code started} is false when a charge from the same Item and slot was already
     * running and kept its start, so a held button that repeats the start never resets it. STALE: an
     * unavailable player or a source that no longer matches its stack, slot or generation. DENIED: a
     * source whose owner lapsed or that is not a held stack.
     */
    record Charged(AbilityOutcome outcome, boolean started, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.STALE, AbilityOutcome.DENIED);
        public Charged {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A charge cannot report " + outcome.code());
            if (started && outcome != AbilityOutcome.APPLIED) throw new IllegalArgumentException("Only an applied charge starts");
            if (detail.length() > 256) throw new IllegalArgumentException("Charge detail exceeds 256 characters");
        }
    }

    /**
     * APPLIED: the charge is released, and {@code charge} is how full it was, from the minimum to 1.
     * CANCELLED: no charge was running, or it was released below its minimum, after its maximum hold or
     * from another slot; any charge is gone either way. STALE and DENIED as for {@link Charged}, leaving
     * the charge as it was.
     */
    record Released(AbilityOutcome outcome, OptionalDouble charge, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.CANCELLED,
            AbilityOutcome.STALE, AbilityOutcome.DENIED);
        public Released {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(charge, "charge"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A release cannot report " + outcome.code());
            if ((outcome == AbilityOutcome.APPLIED) != charge.isPresent())
                throw new IllegalArgumentException("Exactly an applied release reports its charge");
            if (charge.isPresent() && !(charge.getAsDouble() >= 0 && charge.getAsDouble() <= 1))
                throw new IllegalArgumentException("A charge is between 0 and 1");
            if (detail.length() > 256) throw new IllegalArgumentException("Release detail exceeds 256 characters");
        }
    }

    EffectOperation<Charged> charge(Charge request);

    EffectOperation<Released> release(Release request);
}
