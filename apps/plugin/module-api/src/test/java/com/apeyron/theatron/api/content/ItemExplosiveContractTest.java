package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemExplosiveContract.Launch;
import com.apeyron.theatron.api.content.ItemExplosiveContract.Launched;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.ExplosiveProjectile;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ItemExplosiveContractTest {
    private static final UUID PLAYER = UUID.randomUUID();
    private static final UUID SOURCE = UUID.randomUUID();
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", "theatron:staff");
    private static final String ABILITY = "theatron:combat.projectile";

    private static Launch launch(double speed, double power, int charges) {
        return new Launch(PLAYER, ITEM, SOURCE, ExplosiveProjectile.FIREBALL, speed, power, false, charges, ABILITY);
    }

    @Test void launchesAreBoundedLikeItemProjectilesAndExplosionPower() {
        assertEquals(0.05, launch(0.05, 0, 0).speed());
        assertEquals(8, launch(8, 4, 1_000_000).speed());
        for (double speed : new double[] {Math.nextDown(0.05), Math.nextUp(8.0), 0, Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> launch(speed, 1, 0), "speed " + speed);
        for (double power : new double[] {-0.01, Math.nextUp(4.0), Double.NaN, Double.POSITIVE_INFINITY})
            assertThrows(IllegalArgumentException.class, () -> launch(1, power, 0), "power " + power);
        for (int charges : new int[] {-1, 1_000_001})
            assertThrows(IllegalArgumentException.class, () -> launch(1, 1, charges), "charges " + charges);
        assertThrows(IllegalArgumentException.class, () -> new Launch(PLAYER, new RuntimeResourceReference("theatron:block", "theatron:staff"),
            SOURCE, ExplosiveProjectile.FIREBALL, 1, 1, false, 0, ABILITY));
        for (String ability : new String[] {"projectile", "Theatron:combat.projectile", "theatron:", ""})
            assertThrows(IllegalArgumentException.class, () -> new Launch(PLAYER, ITEM, SOURCE, ExplosiveProjectile.FIREBALL, 1, 1, false, 0, ability));
        assertThrows(IllegalArgumentException.class, () -> new Launch(PLAYER, ITEM, SOURCE, ExplosiveProjectile.FIREBALL, 1, 1, false, 0, null));
        assertThrows(NullPointerException.class, () -> new Launch(null, ITEM, SOURCE, ExplosiveProjectile.FIREBALL, 1, 1, false, 0, ABILITY));
        assertThrows(NullPointerException.class, () -> new Launch(PLAYER, null, SOURCE, ExplosiveProjectile.FIREBALL, 1, 1, false, 0, ABILITY));
        assertThrows(NullPointerException.class, () -> new Launch(PLAYER, ITEM, null, ExplosiveProjectile.FIREBALL, 1, 1, false, 0, ABILITY));
        assertThrows(NullPointerException.class, () -> new Launch(PLAYER, ITEM, SOURCE, null, 1, 1, false, 0, ABILITY));
    }

    @Test void aLaunchIsNeverPartialAndNeverFindsNoTarget() {
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.APPLIED, AbilityOutcome.STALE, AbilityOutcome.DENIED,
                AbilityOutcome.INSUFFICIENT_RESOURCE, AbilityOutcome.CANCELLED, AbilityOutcome.FAILED})
            assertEquals(outcome, new Launched(outcome, "").outcome());
        for (var outcome : new AbilityOutcome[] {AbilityOutcome.PARTIAL, AbilityOutcome.NO_ELIGIBLE_TARGET})
            assertThrows(IllegalArgumentException.class, () -> new Launched(outcome, ""), outcome.code());
        assertThrows(IllegalArgumentException.class, () -> new Launched(AbilityOutcome.APPLIED, "x".repeat(257)));
        assertThrows(NullPointerException.class, () -> new Launched(null, ""));
    }

    @Test void kindsCarryVanillasImpactDamageAndTheChargedSkullsRule() {
        assertEquals(6, ExplosiveProjectile.FIREBALL.impactDamage());
        assertEquals(8, ExplosiveProjectile.WITHER_SKULL.impactDamage());
        assertEquals(8, ExplosiveProjectile.CHARGED_WITHER_SKULL.impactDamage());
        assertFalse(ExplosiveProjectile.FIREBALL.charged()); assertFalse(ExplosiveProjectile.WITHER_SKULL.charged());
        assertTrue(ExplosiveProjectile.CHARGED_WITHER_SKULL.charged());
    }
}
