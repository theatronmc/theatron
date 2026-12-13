package com.apeyron.theatron.module.content;

import org.bukkit.entity.*;
import java.util.Map;

/** Shared bounded projectile allowlist for native and Extension Item actions. */
final class ContentProjectileTypes {
    private static final Map<String, Class<? extends Projectile>> PROJECTILES = Map.ofEntries(
        Map.entry("minecraft:arrow", Arrow.class),
        Map.entry("minecraft:spectral_arrow", SpectralArrow.class),
        Map.entry("minecraft:trident", Trident.class),
        Map.entry("minecraft:egg", Egg.class),
        Map.entry("minecraft:ender_pearl", EnderPearl.class),
        Map.entry("minecraft:experience_bottle", ThrownExpBottle.class),
        Map.entry("minecraft:fireball", Fireball.class),
        Map.entry("minecraft:small_fireball", SmallFireball.class),
        Map.entry("minecraft:dragon_fireball", DragonFireball.class),
        Map.entry("minecraft:wither_skull", WitherSkull.class),
        Map.entry("minecraft:llama_spit", LlamaSpit.class),
        Map.entry("minecraft:wind_charge", WindCharge.class),
        Map.entry("minecraft:snowball", Snowball.class));

    private ContentProjectileTypes() {}

    static Class<? extends Projectile> require(String key) {
        var type = PROJECTILES.get(key);
        if (type == null) throw new IllegalArgumentException("projectile is unavailable on this target: " + key);
        return type;
    }
}
