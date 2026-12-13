package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.UUID;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.Particle;

@FunctionalInterface
interface GestureEffectPort {
    void emit(UUID viewer, RenderTarget target, GestureMarkers.Marker marker, String idempotencyKey);

    static GestureEffectPort bukkit() {
        return (viewer, target, marker, idempotencyKey) -> {
            var player = Bukkit.getPlayer(viewer);
            if (player == null || !player.getWorld().getUID().equals(target.world().id())) return;
            var anchor = target.anchor();
            var location = new Location(player.getWorld(), anchor.x(), anchor.y(), anchor.z());
            if (marker.kind() == GestureMarkers.Kind.SOUND) {
                player.playSound(location, marker.resource(), (float) marker.first(), (float) marker.second());
            } else {
                Particle particle = null;
                for (var candidate : Particle.values()) if (candidate.getKey().toString().equals(marker.resource())) { particle = candidate; break; }
                if (particle != null && particle.getDataType() == Void.class)
                    player.spawnParticle(particle, location, (int) marker.first(), marker.second(), marker.second(), marker.second(), marker.third());
            }
        };
    }
}
