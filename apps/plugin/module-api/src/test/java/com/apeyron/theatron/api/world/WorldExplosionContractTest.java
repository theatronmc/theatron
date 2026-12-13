package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldExplosionContract.Exploded;
import com.apeyron.theatron.api.world.WorldExplosionContract.Explosion;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class WorldExplosionContractTest {
    private static final UUID PLAYER = UUID.randomUUID();
    private static final WorldLocation AT = new WorldLocation(UUID.randomUUID(), 0.5, 64, 8.5, 0, 0);
    private static final String ABILITY = "theatron:combat.projectile";
    private static final CompletableFuture<WorldBlockOperationsContract.Outcome> NONE =
        CompletableFuture.completedFuture(WorldBlockOperationsContract.Outcome.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "none"));

    @Test void explosionsAreBoundedByTntsPower() {
        assertEquals(0, new Explosion(PLAYER, AT, Optional.empty(), ExplosiveProjectile.FIREBALL, 0, true, ABILITY).power());
        assertEquals(4, new Explosion(PLAYER, AT, Optional.of(UUID.randomUUID()), ExplosiveProjectile.WITHER_SKULL, 4, false, ABILITY).power());
        for (double power : new double[] {-0.01, Math.nextUp(4.0), Double.NaN, Double.NEGATIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> new Explosion(PLAYER, AT, Optional.empty(), ExplosiveProjectile.FIREBALL,
                power, false, ABILITY), "power " + power);
        for (String ability : new String[] {"projectile", "theatron:Combat", ""})
            assertThrows(IllegalArgumentException.class, () -> new Explosion(PLAYER, AT, Optional.empty(), ExplosiveProjectile.FIREBALL,
                1, false, ability));
        assertThrows(NullPointerException.class, () -> new Explosion(null, AT, Optional.empty(), ExplosiveProjectile.FIREBALL, 1, false, ABILITY));
        assertThrows(NullPointerException.class, () -> new Explosion(PLAYER, null, Optional.empty(), ExplosiveProjectile.FIREBALL, 1, false, ABILITY));
        assertThrows(NullPointerException.class, () -> new Explosion(PLAYER, AT, null, ExplosiveProjectile.FIREBALL, 1, false, ABILITY));
        assertThrows(NullPointerException.class, () -> new Explosion(PLAYER, AT, Optional.empty(), null, 1, false, ABILITY));
    }

    @Test void anImpactReportsHealthOnlyWhenSomethingWasHit() {
        assertEquals(3, new Exploded(AbilityOutcome.APPLIED, 3, 12.5, NONE, "").hits());
        assertEquals(1, new Exploded(AbilityOutcome.PARTIAL, 1, 1, NONE, "").hits());
        assertEquals(WorldExplosionContract.MAX_HITS, new Exploded(AbilityOutcome.APPLIED, WorldExplosionContract.MAX_HITS, 17, NONE, "").hits());
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.NO_ELIGIBLE_TARGET, AbilityOutcome.CANCELLED, AbilityOutcome.DENIED,
                AbilityOutcome.STALE, AbilityOutcome.FAILED}) {
            assertEquals(0, new Exploded(outcome, 0, 0, NONE, "").hits());
            assertThrows(IllegalArgumentException.class, () -> new Exploded(outcome, 1, 1, NONE, ""), outcome.code());
        }
        assertThrows(IllegalArgumentException.class, () -> new Exploded(AbilityOutcome.APPLIED, 0, 0, NONE, ""));
        assertThrows(IllegalArgumentException.class, () -> new Exploded(AbilityOutcome.INSUFFICIENT_RESOURCE, 0, 0, NONE, ""));
        assertThrows(IllegalArgumentException.class, () -> new Exploded(AbilityOutcome.APPLIED, WorldExplosionContract.MAX_HITS + 1, 18, NONE, ""));
        assertThrows(IllegalArgumentException.class, () -> new Exploded(AbilityOutcome.APPLIED, 1, 0, NONE, ""));
        assertThrows(IllegalArgumentException.class, () -> new Exploded(AbilityOutcome.APPLIED, 1, Double.NaN, NONE, ""));
        assertThrows(IllegalArgumentException.class, () -> new Exploded(AbilityOutcome.APPLIED, 1, 1, NONE, "x".repeat(257)));
        assertThrows(NullPointerException.class, () -> new Exploded(AbilityOutcome.APPLIED, 1, 1, null, ""));
    }
}
