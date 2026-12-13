package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import org.bukkit.Location;
import org.bukkit.entity.ThrownPotion;
import org.bukkit.entity.AreaEffectCloud;
import org.bukkit.event.entity.AreaEffectCloudApplyEvent;
import org.bukkit.event.entity.PotionSplashEvent;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionCombatAuthorizationTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void classifiesPlayerAndAnimalTargetsForComposedCombatRules() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer("Target");
        var pig = world.spawn(new Location(world, 4, 64, 4), org.bukkit.entity.Pig.class);

        assertEquals(RegionPolicy.StateRule.PVP, RegionListener.combatAction(player));
        assertEquals(RegionPolicy.StateRule.DAMAGE_ANIMALS, RegionListener.combatAction(pig));
    }

    @Test
    void harmfulSplashComposesPotionUseWithPerTargetCombatAuthorization() {
        var world = MockBukkit.getMock().addSimpleWorld("potion-world");
        var shooter = MockBukkit.getMock().addPlayer("Shooter");
        var target = MockBukkit.getMock().addPlayer("Target");
        Location impact = new Location(world, 5, 64, 5);
        ThrownPotion potion = potion(shooter, impact, List.of(
            effect(PotionEffectType.POISON, org.bukkit.potion.PotionEffectTypeCategory.HARMFUL)));
        Map<org.bukkit.entity.LivingEntity, Double> affected = new LinkedHashMap<>();
        affected.put(target, 1d);
        PotionSplashEvent event = new PotionSplashEvent(potion, affected);
        List<RegionPolicy.StateRule> observed = new ArrayList<>();
        RegionListener listener = new RegionListener(null, (actor, action, position, scope) -> {
            observed.add(action);
            return action == RegionPolicy.StateRule.PVP
                ? RegionAuthorization.Result.deny(RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "arena")
                : RegionAuthorization.Result.allow(RegionAuthorization.Reason.UNRESTRICTED, null);
        }, Logger.getLogger("test"));

        listener.onPotion(event);

        assertEquals(List.of(RegionPolicy.StateRule.POTION_SPLASH, RegionPolicy.StateRule.PVP), observed);
        assertEquals(0d, event.getIntensity(target));
    }

    @Test
    void projectileDamageUsesThePlayerShooterForPvpAuthorization() {
        var world = MockBukkit.getMock().addSimpleWorld("projectile-world");
        var shooter = MockBukkit.getMock().addPlayer("Archer");
        var target = MockBukkit.getMock().addPlayer("Target");
        var arrow = org.mockito.Mockito.spy(world.spawn(new Location(world, 4, 64, 4), org.bukkit.entity.Arrow.class));
        org.mockito.Mockito.doReturn(shooter).when(arrow).getShooter();
        var event = new org.bukkit.event.entity.EntityDamageByEntityEvent(
            arrow, target, org.bukkit.event.entity.EntityDamageEvent.DamageCause.PROJECTILE, 3d);
        RegionListener listener = new RegionListener(null, (actor, action, position, scope) -> {
            assertEquals(shooter.getUniqueId(), actor);
            assertEquals(RegionPolicy.StateRule.PVP, action);
            return RegionAuthorization.Result.deny(
                RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "arena");
        }, Logger.getLogger("test"));

        listener.onDamage(event);

        assertTrue(event.isCancelled());
    }

    @Test
    void indirectDamageSourceResolvesItsCausingPlayer() {
        var player = MockBukkit.getMock().addPlayer("Engineer");
        org.bukkit.damage.DamageSource source = (org.bukkit.damage.DamageSource) Proxy.newProxyInstance(
            RegionCombatAuthorizationTest.class.getClassLoader(),
            new Class<?>[] { org.bukkit.damage.DamageSource.class },
            (proxy, method, arguments) -> switch (method.getName()) {
                case "getCausingEntity" -> player;
                case "isIndirect" -> true;
                default -> primitiveDefault(method.getReturnType());
            });

        assertEquals(player, RegionListener.actor(source));
    }

    @Test
    void harmfulLingeringCloudKeepsAllowedAnimalsAndRemovesDeniedPlayers() {
        var world = MockBukkit.getMock().addSimpleWorld("cloud-world");
        var shooter = MockBukkit.getMock().addPlayer("Alchemist");
        var player = MockBukkit.getMock().addPlayer("Target");
        var pig = world.spawn(new Location(world, 5, 64, 5), org.bukkit.entity.Pig.class);
        var cloud = world.spawn(new Location(world, 5, 64, 5), AreaEffectCloud.class);
        cloud.setSource(shooter);
        cloud.addCustomEffect(effect(PotionEffectType.POISON, org.bukkit.potion.PotionEffectTypeCategory.HARMFUL), true);
        List<org.bukkit.entity.LivingEntity> affected = new ArrayList<>(List.of(player, pig));
        AreaEffectCloudApplyEvent event = new AreaEffectCloudApplyEvent(cloud, affected);
        List<RegionPolicy.StateRule> observed = new ArrayList<>();
        RegionListener listener = new RegionListener(null, (actor, action, position, scope) -> {
            observed.add(action);
            return action == RegionPolicy.StateRule.PVP
                ? RegionAuthorization.Result.deny(RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "arena")
                : RegionAuthorization.Result.allow(RegionAuthorization.Reason.UNRESTRICTED, null);
        }, Logger.getLogger("test"));

        listener.onAreaEffectCloud(event);

        assertEquals(List.of(
            RegionPolicy.StateRule.POTION_SPLASH,
            RegionPolicy.StateRule.PVP,
            RegionPolicy.StateRule.DAMAGE_ANIMALS), observed);
        assertEquals(List.of(pig), event.getAffectedEntities());
    }

    @Test
    void benignLingeringCloudChecksOnlyPotionUse() {
        var world = MockBukkit.getMock().addSimpleWorld("benign-cloud-world");
        var shooter = MockBukkit.getMock().addPlayer("Alchemist");
        var target = MockBukkit.getMock().addPlayer("Target");
        var cloud = world.spawn(new Location(world, 5, 64, 5), AreaEffectCloud.class);
        cloud.setSource(shooter);
        cloud.addCustomEffect(effect(PotionEffectType.SPEED, org.bukkit.potion.PotionEffectTypeCategory.BENEFICIAL), true);
        AreaEffectCloudApplyEvent event = new AreaEffectCloudApplyEvent(
            cloud, new ArrayList<>(List.of(target)));
        List<RegionPolicy.StateRule> observed = new ArrayList<>();
        RegionListener listener = new RegionListener(null, (actor, action, position, scope) -> {
            observed.add(action);
            return RegionAuthorization.Result.allow(RegionAuthorization.Reason.UNRESTRICTED, null);
        }, Logger.getLogger("test"));

        listener.onAreaEffectCloud(event);

        assertEquals(List.of(RegionPolicy.StateRule.POTION_SPLASH), observed);
        assertEquals(List.of(target), event.getAffectedEntities());
    }

    @Test
    void unattributableLingeringCloudDoesNotAuthorizeOrMutateTargets() {
        var world = MockBukkit.getMock().addSimpleWorld("unattributed-cloud-world");
        var target = MockBukkit.getMock().addPlayer("Target");
        var cloud = world.spawn(new Location(world, 5, 64, 5), AreaEffectCloud.class);
        cloud.addCustomEffect(effect(PotionEffectType.POISON, org.bukkit.potion.PotionEffectTypeCategory.HARMFUL), true);
        AreaEffectCloudApplyEvent event = new AreaEffectCloudApplyEvent(
            cloud, new ArrayList<>(List.of(target)));
        RegionListener listener = new RegionListener(null, (actor, action, position, scope) -> {
            throw new AssertionError("unattributed effects must not be treated as player actions");
        }, Logger.getLogger("test"));

        listener.onAreaEffectCloud(event);

        assertEquals(false, event.isCancelled());
        assertEquals(List.of(target), event.getAffectedEntities());
    }

    private static ThrownPotion potion(
        org.bukkit.entity.Player shooter,
        Location location,
        List<PotionEffect> effects
    ) {
        return (ThrownPotion) Proxy.newProxyInstance(
            RegionCombatAuthorizationTest.class.getClassLoader(),
            new Class<?>[] { ThrownPotion.class },
            (proxy, method, arguments) -> switch (method.getName()) {
                case "getShooter" -> shooter;
                case "getLocation" -> location;
                case "getEffects" -> effects;
                case "getUniqueId" -> java.util.UUID.fromString(
                    "00000000-0000-0000-0000-000000000901");
                case "isValid" -> true;
                case "isDead" -> false;
                default -> primitiveDefault(method.getReturnType());
            });
    }

    private static Object primitiveDefault(Class<?> type) {
        if (!type.isPrimitive()) return null;
        if (type == boolean.class) return false;
        if (type == byte.class) return (byte) 0;
        if (type == short.class) return (short) 0;
        if (type == int.class) return 0;
        if (type == long.class) return 0L;
        if (type == float.class) return 0f;
        if (type == double.class) return 0d;
        if (type == char.class) return '\0';
        return null;
    }
    private static PotionEffect effect(PotionEffectType original, org.bukkit.potion.PotionEffectTypeCategory category) {
        var type = org.mockito.Mockito.spy(original);
        org.mockito.Mockito.doReturn(category).when(type).getCategory();
        return new PotionEffect(type, 100, 0);
    }
}
