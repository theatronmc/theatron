package com.apeyron.theatron.module.citizens;

import org.bukkit.entity.EntityType;
import org.bukkit.Location;
import org.bukkit.World;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.lang.reflect.Proxy;

final class CitizensFlowActionsTest {
    @Test
    void curatedAnimationsAreAcceptedOnlyForLivingEntities() {
        assertTrue(CitizensV2Provider.isAnimationCompatible(EntityType.VILLAGER, "swing-main"));
        assertTrue(CitizensV2Provider.isAnimationCompatible(EntityType.PLAYER, "sleep"));
        assertTrue(CitizensV2Provider.isAnimationCompatible(EntityType.FOX, "sleep"));
        assertFalse(CitizensV2Provider.isAnimationCompatible(EntityType.ARMOR_STAND, "swing-main"));
        assertFalse(CitizensV2Provider.isAnimationCompatible(EntityType.COW, "swing-main"));
        assertFalse(CitizensV2Provider.isAnimationCompatible(EntityType.VILLAGER, "crouch"));
        assertFalse(CitizensV2Provider.isAnimationCompatible(EntityType.VILLAGER, "raw-animation"));
    }

    @Test
    void chaseDistanceHasARealWorldAndRadiusBoundary() {
        World world = world();
        assertTrue(CitizensV2Provider.sameWorldAndWithin(new Location(world, 0, 64, 0), new Location(world, 16, 64, 0), 16));
        assertFalse(CitizensV2Provider.sameWorldAndWithin(new Location(world, 0, 64, 0), new Location(world, 17, 64, 0), 16));
        assertFalse(CitizensV2Provider.sameWorldAndWithin(new Location(world, 0, 64, 0), new Location(world(), 1, 64, 0), 16));
    }

    private static World world() {
        return (World) Proxy.newProxyInstance(World.class.getClassLoader(), new Class<?>[] { World.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "equals" -> proxy == args[0];
                case "hashCode" -> System.identityHashCode(proxy);
                default -> null;
            });
    }
}
