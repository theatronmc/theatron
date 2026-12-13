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

/** Live entity mutation with an explicit target. Missing targets never fall back to the actor. */
public interface WorldEntityEffectsContract extends AtMostOnceModuleContract {
    /**
     * 3.1 adds {@link Launch}, knockback with separate horizontal and vertical parts (Sprint 133 combos);
     * 3.0 confirms damage from Paper's own damage event and the health change; 2.0 only dispatched it.
     */
    String VERSION = "3.1.0";
    Capability<WorldEntityEffectsContract> CAPABILITY = new Capability<>("theatron:entity-effects", WorldEntityEffectsContract.class);
    /** Largest knockback or launch velocity component, in blocks per tick. */
    double MAX_VELOCITY = 16;

    /** Potion, knockback and launch only: DISPATCHED means the Paper call returned, not that its effect was accepted or visible. */
    enum Result { DISPATCHED, ACTOR_UNAVAILABLE, TARGET_UNAVAILABLE }

    sealed interface Request extends EffectRequest permits Potion, Knockback, Launch { UUID targetId(); }

    record Potion(UUID playerId, UUID targetId, String effectKey, int durationTicks, int amplifier) implements Request {
        public Potion {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(targetId, "targetId");
            if (effectKey == null || effectKey.length() > 128 || !effectKey.matches("[a-z0-9._-]+:[a-z0-9/._-]+"))
                throw new IllegalArgumentException("Namespaced potion effect key required");
            if (durationTicks < 1 || durationTicks > 1_728_000 || amplifier < 0 || amplifier > 255)
                throw new IllegalArgumentException("Potion duration or amplifier out of range");
        }
    }

    record Knockback(UUID playerId, UUID targetId, double strength) implements Request {
        public Knockback {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(targetId, "targetId");
            if (!Double.isFinite(strength) || strength < 0 || strength > MAX_VELOCITY)
                throw new IllegalArgumentException("Knockback strength must be finite and between 0 and 16");
        }
    }

    /**
     * Replaces the target's velocity: {@code horizontal} away from the actor on the ground plane (along
     * the actor's facing when they stand on the same column) and {@code vertical} upward.
     */
    record Launch(UUID playerId, UUID targetId, double horizontal, double vertical) implements Request {
        public Launch {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(targetId, "targetId");
            if (!Double.isFinite(horizontal) || horizontal < 0 || horizontal > MAX_VELOCITY
                || !Double.isFinite(vertical) || vertical < 0 || vertical > MAX_VELOCITY)
                throw new IllegalArgumentException("Launch components must be finite and between 0 and 16");
        }
    }

    /** Attributed damage. {@code ability} names the entry that asks, for causation and diagnostics. */
    record Damage(UUID playerId, UUID targetId, double amount, String ability) implements EffectRequest {
        public Damage {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(targetId, "targetId");
            if (!Double.isFinite(amount) || amount < 0.01 || amount > 2048)
                throw new IllegalArgumentException("Damage amount must be finite and between 0.01 and 2048");
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * What damage actually did. APPLIED carries {@code dealt}, the health the target lost; every other
     * outcome carries none. NO_ELIGIBLE_TARGET covers a missing, dead or immune target and a hit that
     * removed no health; CANCELLED is Paper's damage event cancelled; STALE an unavailable actor;
     * DENIED the recursion cap; FAILED a change Paper did not report through its damage event.
     */
    record Damaged(AbilityOutcome outcome, OptionalDouble dealt, String detail) {
        private static final EnumSet<AbilityOutcome> OUTCOMES = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.NO_ELIGIBLE_TARGET,
            AbilityOutcome.CANCELLED, AbilityOutcome.STALE, AbilityOutcome.DENIED, AbilityOutcome.FAILED);
        public Damaged {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(dealt, "dealt"); Objects.requireNonNull(detail, "detail");
            if (!OUTCOMES.contains(outcome)) throw new IllegalArgumentException("Damage cannot report " + outcome.code());
            if ((outcome == AbilityOutcome.APPLIED) != dealt.isPresent())
                throw new IllegalArgumentException("Exactly applied damage reports what it dealt");
            if (dealt.isPresent() && !(Double.isFinite(dealt.getAsDouble()) && dealt.getAsDouble() > 0))
                throw new IllegalArgumentException("Dealt damage must be finite and positive");
            if (detail.length() > 256) throw new IllegalArgumentException("Damage detail exceeds 256 characters");
        }
        public static Damaged applied(double dealt) { return new Damaged(AbilityOutcome.APPLIED, OptionalDouble.of(dealt), "applied"); }
        public static Damaged refused(AbilityOutcome outcome, String detail) { return new Damaged(outcome, OptionalDouble.empty(), detail); }
    }

    EffectOperation<Result> submit(Request request);

    EffectOperation<Damaged> damage(Damage request);
}
