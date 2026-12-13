package com.apeyron.theatron.api.player;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Capped healing that reports exactly what it restored, which Player effects HEAL cannot. */
public interface PlayerHealingContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<PlayerHealingContract> CAPABILITY = new Capability<>("theatron:player-healing", PlayerHealingContract.class);

    /**
     * Restores at most {@code amount}, never past current maximum health, in one server-thread commit.
     * The heal is offered to other plugins as a CUSTOM {@code EntityRegainHealthEvent} first: a cancelled
     * event is DENIED, and a changed amount is the amount applied. APPLIED reports the exact delta
     * written. A player at full health is NO_ELIGIBLE_TARGET, and no event is fired for it; an offline or
     * dead player is STALE. Every refusal leaves health untouched. No retry and no refund.
     */
    EffectOperation<Healing> heal(Request request);

    record Request(UUID playerId, double amount) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            if (!Double.isFinite(amount) || amount <= 0 || amount > 100_000) throw new IllegalArgumentException("Invalid heal amount");
        }
    }

    /** Only APPLIED restores anything, and it always restores something. */
    record Healing(AbilityOutcome outcome, double restored) {
        public Healing {
            Objects.requireNonNull(outcome, "outcome");
            if (!Double.isFinite(restored) || restored < 0 || (outcome == AbilityOutcome.APPLIED) != (restored > 0))
                throw new IllegalArgumentException("Only an applied heal restores health");
        }
    }
}
