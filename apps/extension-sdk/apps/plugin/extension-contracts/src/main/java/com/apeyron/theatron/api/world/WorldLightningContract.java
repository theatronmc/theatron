package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.EnumSet;
import java.util.Objects;
import java.util.UUID;

/**
 * Lightning an ability calls down where the player is looking (Sprint 133). World resolves the point when
 * the strike happens, by a block ray trace from the player's eye; open air within range is no target.
 * Every strike is placed around that original point, never around the previous strike. A damaging strike is
 * the vanilla bolt attributed to the player, so Paper's own lightning, ignition and damage events carry
 * every protection decision; a visual strike harms and ignites nothing.
 */
public interface WorldLightningContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<WorldLightningContract> CAPABILITY = new Capability<>("theatron:world-lightning", WorldLightningContract.class);
    int MAX_RANGE = 32;
    int MAX_STRIKES = 8;
    double MAX_SPREAD = 4;

    /** {@code ability} names the entry that asks, for causation and diagnostics. */
    record Strike(UUID playerId, int range, int strikes, double spread, boolean damaging, String ability) implements EffectRequest {
        public Strike {
            Objects.requireNonNull(playerId, "playerId");
            if (range < 1 || range > MAX_RANGE) throw new IllegalArgumentException("Strike range must be 1–32 blocks");
            if (strikes < 1 || strikes > MAX_STRIKES) throw new IllegalArgumentException("A use calls down 1–8 strikes");
            if (!Double.isFinite(spread) || spread < 0 || spread > MAX_SPREAD)
                throw new IllegalArgumentException("Strike spread must be finite and 0–4 blocks");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * APPLIED when every strike stood, PARTIAL when some were cancelled or fell in an unloaded chunk,
     * CANCELLED when none stood; {@code landed} counts the strikes that stood. NO_ELIGIBLE_TARGET is no
     * block within range; STALE an unavailable player; DENIED the recursion cap.
     */
    record Struck(AbilityOutcome outcome, int landed, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.PARTIAL,
            AbilityOutcome.CANCELLED, AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.STALE, AbilityOutcome.DENIED);
        public Struck {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A strike cannot report " + outcome.code());
            boolean stood = outcome == AbilityOutcome.APPLIED || outcome == AbilityOutcome.PARTIAL;
            if (landed < 0 || landed > MAX_STRIKES || stood != (landed > 0))
                throw new IllegalArgumentException("Only an applied or partial strike reports what stood");
            if (detail.length() > 256) throw new IllegalArgumentException("Strike detail exceeds 256 characters");
        }
        public static Struck refused(AbilityOutcome outcome, String detail) { return new Struck(outcome, 0, detail); }
    }

    EffectOperation<Struck> strike(Strike request);
}
