package com.apeyron.theatron.module.citizens;

import org.bukkit.entity.Arrow;
import org.bukkit.entity.Player;
import org.bukkit.entity.Skeleton;
import org.bukkit.entity.Zombie;
import org.bukkit.event.entity.EntityDamageEvent.DamageCause;
import org.bukkit.projectiles.ProjectileSource;
import org.junit.jupiter.api.Test;

import static com.apeyron.theatron.module.citizens.CitizensV2Provider.damagingPlayer;
import static com.apeyron.theatron.module.citizens.CitizensV2Provider.leftClicker;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class CitizensV2ProviderHitAttributionTest {
    private final Player ada = mock(Player.class);

    @Test void aLeftClickIsOnlyThePlayersOwnMeleeSwing() {
        assertSame(ada, leftClicker(DamageCause.ENTITY_ATTACK, ada));
        assertNull(leftClicker(DamageCause.ENTITY_SWEEP_ATTACK, ada));
        assertNull(leftClicker(DamageCause.THORNS, ada));
        assertNull(leftClicker(DamageCause.PROJECTILE, shotBy(ada)));
        assertNull(leftClicker(DamageCause.ENTITY_ATTACK, mock(Zombie.class)));
    }

    @Test void damageCountsForThePlayerOrTheShooterOfTheirProjectileButNeverForThorns() {
        assertSame(ada, damagingPlayer(DamageCause.ENTITY_ATTACK, ada));
        assertSame(ada, damagingPlayer(DamageCause.ENTITY_SWEEP_ATTACK, ada));
        assertSame(ada, damagingPlayer(DamageCause.PROJECTILE, shotBy(ada)));
        assertNull(damagingPlayer(DamageCause.THORNS, ada));
        assertNull(damagingPlayer(DamageCause.ENTITY_ATTACK, mock(Zombie.class)));
        assertNull(damagingPlayer(DamageCause.PROJECTILE, shotBy(mock(Skeleton.class))));
        assertNull(damagingPlayer(DamageCause.PROJECTILE, shotBy(null)));
    }

    private static Arrow shotBy(ProjectileSource shooter) {
        Arrow arrow = mock(Arrow.class);
        when(arrow.getShooter()).thenReturn(shooter);
        return arrow;
    }
}
