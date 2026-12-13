package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.EnumSet;
import java.util.Objects;
import java.util.OptionalDouble;
import java.util.UUID;

/**
 * One shaped strike (Sprint 133): World selects the targets exactly as {@link WorldEntityTargetsContract}
 * does and damages each of them once, through the same confirmed damage as
 * {@link WorldEntityEffectsContract#damage}, inside the caller's causation. Selection and every hit are
 * one module operation, so an ability that strikes many targets still claims only one.
 */
public interface WorldEntityStrikesContract extends AtMostOnceModuleContract {
    /** 1.1 adds knockback to a strike; a 1.0 strike is one with none. */
    String VERSION = "1.1.0";
    Capability<WorldEntityStrikesContract> CAPABILITY = new Capability<>("theatron:entity-strikes", WorldEntityStrikesContract.class);
    /** Strongest push, the bound {@link WorldEntityEffectsContract.Knockback} already has. */
    double MAX_KNOCKBACK = 16;

    /**
     * {@code amount} is dealt to every selected target; {@code ability} names the asking entry. Each
     * target that loses health is then pushed along the caster's view, flattened, at {@code knockback}
     * blocks per tick, lifted as vanilla lifts a grounded target (at most 0.4). Zero pushes nobody.
     */
    record Strike(UUID playerId, EntityTargetShape shape, int maxTargets, double amount, String ability, double knockback)
        implements EffectRequest {
        public Strike {
            new WorldEntityTargetsContract.Selection(playerId, shape, maxTargets);
            new WorldEntityEffectsContract.Damage(playerId, playerId, amount, ability);
            if (!Double.isFinite(knockback) || knockback < 0 || knockback > MAX_KNOCKBACK)
                throw new IllegalArgumentException("Knockback must be finite and between 0 and 16");
        }
        /** A strike that pushes nobody, as every 1.0 strike was. */
        public Strike(UUID playerId, EntityTargetShape shape, int maxTargets, double amount, String ability) {
            this(playerId, shape, maxTargets, amount, ability, 0);
        }
        public WorldEntityTargetsContract.Selection selection() { return new WorldEntityTargetsContract.Selection(playerId, shape, maxTargets); }
    }

    /**
     * What the strike did. {@code selected} targets were chosen and {@code applied} of them lost health;
     * {@code dealt} is the total they lost and is present exactly when something was applied.
     * APPLIED: every selected target. PARTIAL: some, and it continues like APPLIED. Otherwise nothing was
     * dealt and the outcome is the most serious reason: FAILED, STALE (the caster left), DENIED (the
     * recursion cap), CANCELLED (every hit cancelled) or NO_ELIGIBLE_TARGET (nobody selected, or every
     * hit removed no health).
     */
    record Struck(AbilityOutcome outcome, int selected, int applied, OptionalDouble dealt, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.PARTIAL,
            AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.CANCELLED, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED);
        public Struck {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(dealt, "dealt"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("A strike cannot report " + outcome.code());
            if (selected < 0 || selected > WorldEntityTargetsContract.MAX_TARGETS || applied < 0 || applied > selected)
                throw new IllegalArgumentException("Strike counts out of range");
            boolean some = applied > 0;
            if (outcome == AbilityOutcome.APPLIED ? applied != selected || !some
                : outcome == AbilityOutcome.PARTIAL ? !some || applied == selected : some)
                throw new IllegalArgumentException(outcome.code() + " does not match " + applied + " of " + selected + " applied");
            if (some != dealt.isPresent()) throw new IllegalArgumentException("Exactly a strike that applied reports what it dealt");
            if (dealt.isPresent() && !(Double.isFinite(dealt.getAsDouble()) && dealt.getAsDouble() > 0))
                throw new IllegalArgumentException("Dealt damage must be finite and positive");
            if (detail.length() > 256) throw new IllegalArgumentException("Strike detail exceeds 256 characters");
        }
    }

    EffectOperation<Struck> strike(Strike request);
}
