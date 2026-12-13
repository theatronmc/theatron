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
 * Bleeding started by an Item (Sprint 133): damage over time from one source Item, attacker and
 * victim. Content owns the bleed and its lifecycle; every tick is World's confirmed, attributed damage.
 * A second start for the same key refreshes the remaining ticks instead of adding a timer.
 */
public interface ItemBleedContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemBleedContract> CAPABILITY = new Capability<>("theatron:item-bleeds", ItemBleedContract.class);
    /**
     * Faster ticks fall inside vanilla's invulnerability window and are absorbed, and a floor of 20
     * bounds a bleed to 60 ticks at the maximum duration.
     */
    int MIN_INTERVAL_TICKS = 20;
    int MAX_DURATION_TICKS = 1_200;

    /** {@code ability} names the entry that asks, for causation and diagnostics. */
    record Request(UUID playerId, RuntimeResourceReference item, UUID victimId, double damage, int intervalTicks,
                   int durationTicks, String ability) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(victimId, "victimId");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("A typed Item is required");
            if (!Double.isFinite(damage) || damage < 0.01 || damage > 2048)
                throw new IllegalArgumentException("Bleed damage must be finite and between 0.01 and 2048");
            if (intervalTicks < MIN_INTERVAL_TICKS || durationTicks > MAX_DURATION_TICKS || intervalTicks > durationTicks)
                throw new IllegalArgumentException("Bleed interval must be at least 20 ticks and fit within a duration of at most 1,200");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * APPLIED started a bleed, or refreshed the one already running for the key ({@code refreshed}).
     * NO_ELIGIBLE_TARGET is a missing, dead or self target; STALE an unavailable attacker or an Item the
     * active plan no longer holds; DENIED a start from bleed damage itself or exhausted capacity; FAILED
     * no damage provider. Every refusal leaves every bleed as it was.
     */
    record Bled(AbilityOutcome outcome, boolean refreshed, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED,
            AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED);
        public Bled {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A bleed cannot report " + outcome.code());
            if (refreshed && outcome != AbilityOutcome.APPLIED) throw new IllegalArgumentException("Only an applied bleed refreshes");
            if (detail.length() > 256) throw new IllegalArgumentException("Bleed detail exceeds 256 characters");
        }
    }

    EffectOperation<Bled> bleed(Request request);
}
