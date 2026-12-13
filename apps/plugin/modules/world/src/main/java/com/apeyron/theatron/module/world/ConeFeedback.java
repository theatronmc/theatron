package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.EntityTargetShape;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Strike;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract.Struck;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.entity.Player;

/** Immediate vanilla sweep feedback for guided cone attacks. */
final class ConeFeedback {
    private ConeFeedback() {}

    static void show(Player caster, Strike request, Struck result) {
        if (!request.ability().equals("theatron:combat.filtered-cone") || !(request.shape() instanceof EntityTargetShape.Cone)) return;
        try {
            EffectInvocation.requireActive();
            var eye = caster.getEyeLocation();
            var point = eye.clone().add(eye.getDirection().normalize().multiply(Math.min(1.5, request.shape().range())));
            caster.spawnParticle(Particle.SWEEP_ATTACK, point, 1, 0, 0, 0, 0);
            caster.playSound(eye, result.applied() > 0 ? Sound.ENTITY_PLAYER_ATTACK_SWEEP : Sound.ENTITY_PLAYER_ATTACK_WEAK,
                0.8f, result.applied() > 0 ? 1.0f : 0.8f);
        } catch (RuntimeException ignored) {
            // Presentation cannot change damage or admission outcome.
        }
    }
}
