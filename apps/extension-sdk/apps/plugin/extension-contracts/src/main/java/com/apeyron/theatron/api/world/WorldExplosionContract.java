package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.function.BooleanSupplier;

/**
 * What an Item's explosive projectile does where it lands (Sprint 133 Ticket 10). A module capability,
 * not an Extension contract: only the module that owns the projectile calls it, on the server thread,
 * inside the causation frame that launched it, when the projectile hits something.
 *
 * <p>Every hit is World's one confirmed damage path, credited to the player: the entity struck takes
 * the projectile's impact damage, then, with an explosion power, each eligible living entity within
 * twice the power takes vanilla's explosion damage for its distance and exposure, nearest first, at
 * most {@link WorldEntityTargetsContract#MAX_TARGETS}. With terrain the blocks the explosion reaches
 * become one job on World's block-operation budget, each broken only when a {@code BlockBreakEvent}
 * for that block and player survives. Without terrain no block changes and nothing burns.
 */
public interface WorldExplosionContract {
    Capability<WorldExplosionContract> CAPABILITY = new Capability<>("theatron:world-explosions", WorldExplosionContract.class);

    /** The largest explosion power, TNT's. Zero explodes nothing: only the entity struck is hurt. */
    double MAX_POWER = 4;
    /** Damage calls one impact makes: the entity struck, then the explosion's targets. */
    int MAX_HITS = WorldEntityTargetsContract.MAX_TARGETS + 1;

    /**
     * A projectile of {@code kind} landed at {@code location} for {@code playerId}, striking {@code struck}
     * when it hit an entity. {@code ability} names the entry that launched it, for causation and diagnostics.
     */
    record Explosion(UUID playerId, WorldLocation location, Optional<UUID> struck, ExplosiveProjectile kind, double power,
                     boolean terrain, String ability) {
        public Explosion {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(location, "location");
            Objects.requireNonNull(struck, "struck"); Objects.requireNonNull(kind, "kind");
            if (!Double.isFinite(power) || power < 0 || power > MAX_POWER)
                throw new IllegalArgumentException("Explosion power must be finite and between 0 and " + MAX_POWER);
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * What the impact dealt: {@code hits} damage calls that took health and their total {@code dealt}.
     * APPLIED when every attempted hit took health, PARTIAL when some did; with none, the most serious
     * refusal (FAILED, STALE, DENIED, CANCELLED) or NO_ELIGIBLE_TARGET. {@code terrain} completes when the
     * block job ends, or at once with NO_ELIGIBLE_TARGET when there is none.
     */
    record Exploded(AbilityOutcome outcome, int hits, double dealt, CompletionStage<WorldBlockOperationsContract.Outcome> terrain,
                    String detail) {
        private static final EnumSet<AbilityOutcome> LANDED = EnumSet.of(AbilityOutcome.APPLIED, AbilityOutcome.PARTIAL);
        public Exploded {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(terrain, "terrain"); Objects.requireNonNull(detail, "detail");
            if (outcome == AbilityOutcome.INSUFFICIENT_RESOURCE) throw new IllegalArgumentException("An impact has no resource to lack");
            if (hits < 0 || hits > MAX_HITS) throw new IllegalArgumentException("Hits must be between 0 and " + MAX_HITS);
            if (LANDED.contains(outcome) != (hits > 0)) throw new IllegalArgumentException("Exactly applied and partial impacts took health");
            if (!Double.isFinite(dealt) || dealt < 0 || (hits == 0) != (dealt == 0))
                throw new IllegalArgumentException("Dealt health must be finite, and positive exactly when something was hit");
            if (detail.length() > 256) throw new IllegalArgumentException("Impact detail exceeds 256 characters");
        }
    }

    /**
     * Resolves the impact now. {@code owner} says whether the projectile's owner still holds it: asked
     * before the impact and before every block its terrain job breaks later.
     */
    Exploded explode(Explosion request, BooleanSupplier owner);
}
