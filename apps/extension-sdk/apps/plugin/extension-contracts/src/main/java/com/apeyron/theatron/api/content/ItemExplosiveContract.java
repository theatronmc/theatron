package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.ExplosiveProjectile;
import com.apeyron.theatron.api.world.WorldExplosionContract;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.EnumSet;
import java.util.Objects;
import java.util.UUID;

/**
 * Launch an Item's fireball or wither skull (Sprint 133 Ticket 10), through the same attributed launch
 * as {@code theatron:item-projectiles}. Keyed on the admitted {@code sourceId} like charges: the
 * observed stack must still be held with at least {@code charges} charges. The launch pays them itself
 * (2.0.0): checked before, spent after, in the one operation, through {@code theatron:item-charges}' own
 * guards and exhaustion policy. A refused launch pays nothing; an applied one has paid exactly once, and a
 * projectile whose debit is refused is removed before it is reported. The projectile has the player as
 * shooter and flies at {@code speed} until it lands; there World resolves its impact
 * ({@link WorldExplosionContract}) inside the launch's causation, and its hits, kills and broken blocks
 * are credited to the player and the Item. Vanilla's own hit and explosion never happen. Logout, death,
 * world change and publication remove it unexploded.
 */
public interface ItemExplosiveContract extends AtMostOnceModuleContract {
    String VERSION = "2.0.0";
    Capability<ItemExplosiveContract> CAPABILITY = new Capability<>("theatron:item-explosives", ItemExplosiveContract.class);

    /** The speed bound of {@code theatron:item-projectiles}' velocity, in blocks per tick. */
    double MIN_SPEED = 0.05;
    double MAX_SPEED = 8;
    int MAX_CHARGES = 1_000_000;
    /** A projectile still flying after this many ticks is removed unexploded. */
    int MAX_FLIGHT_TICKS = 1_200;

    record Launch(UUID playerId, RuntimeResourceReference item, UUID sourceId, ExplosiveProjectile kind, double speed,
                  double power, boolean terrain, int charges, String ability) implements EffectRequest {
        public Launch {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(item, "item");
            Objects.requireNonNull(sourceId, "sourceId"); Objects.requireNonNull(kind, "kind");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Typed Item required");
            if (!Double.isFinite(speed) || speed < MIN_SPEED || speed > MAX_SPEED)
                throw new IllegalArgumentException("Speed must be finite and between " + MIN_SPEED + " and " + MAX_SPEED);
            if (!Double.isFinite(power) || power < 0 || power > WorldExplosionContract.MAX_POWER)
                throw new IllegalArgumentException("Explosion power must be finite and between 0 and " + WorldExplosionContract.MAX_POWER);
            if (charges < 0 || charges > MAX_CHARGES) throw new IllegalArgumentException("Charges must be between 0 and " + MAX_CHARGES);
            if (ability == null || !ability.matches("[a-z][a-z0-9-]{0,47}:[a-z][a-z0-9._-]{0,79}"))
                throw new IllegalArgumentException("Namespaced ability ID required");
        }
    }

    /**
     * APPLIED: the projectile is flying and its charges are paid, which promises no hit. STALE: the observed
     * stack is no longer held, before the launch or by the time it pays, or the player is gone. DENIED: the
     * source's owner lapsed, or the impact would be deeper than the recursion cap. INSUFFICIENT_RESOURCE:
     * fewer than the needed charges, or the shared projectile budget is full. CANCELLED: the server refused
     * the launch. FAILED: no explosion provider, an Item without charges asked for some, or the server
     * threw. Nothing but APPLIED launched anything or spent a charge.
     */
    record Launched(AbilityOutcome outcome, String detail) {
        private static final EnumSet<AbilityOutcome> NEVER = EnumSet.of(AbilityOutcome.PARTIAL, AbilityOutcome.NO_ELIGIBLE_TARGET);
        public Launched {
            Objects.requireNonNull(outcome, "outcome"); Objects.requireNonNull(detail, "detail");
            if (NEVER.contains(outcome)) throw new IllegalArgumentException("A launch is never " + outcome.code());
            if (detail.length() > 256) throw new IllegalArgumentException("Launch detail exceeds 256 characters");
        }
    }

    EffectOperation<Launched> launch(Launch request);
}
