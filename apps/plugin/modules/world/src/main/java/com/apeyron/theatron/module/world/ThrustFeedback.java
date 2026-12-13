package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.EntityTargetShape;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Strike;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Struck;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.entity.Player;

/** Immediate, caster-local feedback. No HUD channel, scheduled task or gameplay mutation is owned here. */
final class ThrustFeedback {
    private ThrustFeedback() {}

    static void show(Player caster, Strike request, Struck result) {
        if (!request.ability().equals("theatron:combat.thrust") || !(request.shape() instanceof EntityTargetShape.Line)) return;
        try {
            EffectInvocation.requireActive();
            var eye = caster.getEyeLocation();
            var direction = eye.getDirection().normalize();
            double reach = request.shape().range();
            // Cosmetic tracing must never probe an unloaded chunk. Check the entire segment's chunk bounds first.
            var end = eye.clone().add(direction.clone().multiply(reach));
            boolean loaded = true;
            for (int x = Math.min(eye.getBlockX(), end.getBlockX()) >> 4; x <= (Math.max(eye.getBlockX(), end.getBlockX()) >> 4); x++)
                for (int z = Math.min(eye.getBlockZ(), end.getBlockZ()) >> 4; z <= (Math.max(eye.getBlockZ(), end.getBlockZ()) >> 4); z++)
                    loaded &= caster.getWorld().isChunkLoaded(x, z);
            if (!loaded) reach = 0;
            var obstruction = reach > 0 ? caster.getWorld().rayTraceBlocks(eye, direction, reach, FluidCollisionMode.NEVER, true) : null;
            if (obstruction != null) reach = Math.min(reach, obstruction.getHitPosition().distance(eye.toVector()));
            // At most 64 points for the contract's maximum 32-block reach; never show a strike through a wall.
            for (double distance = 0.5; distance <= reach; distance += 0.5) {
                var point = eye.clone().add(direction.clone().multiply(distance));
                caster.spawnParticle(Particle.END_ROD, point, 1, 0, 0, 0, 0);
            }
            caster.playSound(eye, result.applied() > 0 ? Sound.ENTITY_PLAYER_ATTACK_STRONG : Sound.ENTITY_PLAYER_ATTACK_WEAK,
                0.7f, result.applied() > 0 ? 1.2f : 0.8f);
        } catch (RuntimeException ignored) {
            // Presentation cannot turn confirmed damage into a failed operation or bypass a protection decision.
        }
    }
}
