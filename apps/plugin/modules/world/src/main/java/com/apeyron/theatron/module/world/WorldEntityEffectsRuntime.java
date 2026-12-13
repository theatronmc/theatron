package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import java.util.ArrayDeque;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.entity.EntityDamageByEntityEvent;

final class WorldEntityEffectsRuntime implements WorldEntityEffectsContract, Listener, AutoCloseable {
    private final Function<UUID, Player> players;
    private final Function<UUID, Entity> entities;
    private final BooleanSupplier serverThread;
    /** Damage calls in flight on the server thread, innermost first. Paper raises their events synchronously. */
    private final ArrayDeque<PendingDamage> pending = new ArrayDeque<>();
    private boolean active = true;

    WorldEntityEffectsRuntime(Function<UUID, Player> players, Function<UUID, Entity> entities, BooleanSupplier serverThread) {
        this.players = Objects.requireNonNull(players);
        this.entities = Objects.requireNonNull(entities);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public EffectOperation<Result> submit(Request request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(apply(request))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    @Override public EffectOperation<Damaged> damage(Damage request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(confirm(request))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    private Result apply(Request request) {
        Player actor = players.apply(request.playerId());
        if (actor == null || !actor.isOnline() || actor.isDead()) return Result.ACTOR_UNAVAILABLE;
        Entity selected = entities.apply(request.targetId());
        if (!(selected instanceof LivingEntity target) || !targetAvailable(target)) return Result.TARGET_UNAVAILABLE;
        Runnable mutation = switch (request) {
            case Knockback knockback -> {
                var direction = target.getLocation().toVector().subtract(actor.getLocation().toVector());
                if (direction.lengthSquared() == 0) direction = actor.getLocation().getDirection();
                var velocity = direction.normalize().multiply(knockback.strength());
                yield () -> target.setVelocity(velocity);
            }
            case Launch launch -> {
                var away = target.getLocation().toVector().subtract(actor.getLocation().toVector()).setY(0);
                if (away.lengthSquared() == 0) away = actor.getLocation().getDirection().setY(0);
                var velocity = (away.lengthSquared() == 0 ? away : away.normalize().multiply(launch.horizontal())).setY(launch.vertical());
                yield () -> target.setVelocity(velocity);
            }
            case Potion potion -> {
                var type = org.bukkit.Registry.EFFECT.get(org.bukkit.NamespacedKey.fromString(potion.effectKey()));
                if (type == null) throw new IllegalArgumentException("Potion effect is unavailable: " + potion.effectKey());
                var effect = new org.bukkit.potion.PotionEffect(type, potion.durationTicks(), potion.amplifier());
                yield () -> target.addPotionEffect(effect);
            }
        };
        if (!actor.isOnline() || actor.isDead()) return Result.ACTOR_UNAVAILABLE;
        if (!targetAvailable(target)) return Result.TARGET_UNAVAILABLE;
        requireActive();
        EffectInvocation.requireActive();
        mutation.run();
        return Result.DISPATCHED;
    }

    /**
     * Real attributed damage, then the truth: Paper's own event for this call decides cancellation,
     * and the health the target actually lost decides the amount. Nothing is subtracted by hand.
     * Shaped strikes call this for each of their targets: there is no second damage path.
     */
    Damaged confirm(Damage request) {
        Player actor = players.apply(request.playerId());
        if (actor == null || !actor.isOnline() || actor.isDead())
            return Damaged.refused(AbilityOutcome.STALE, "The attributed player is unavailable");
        Entity selected = entities.apply(request.targetId());
        if (!(selected instanceof LivingEntity target) || !targetAvailable(target))
            return Damaged.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The selected living entity is unavailable");
        // Work admitted by a native observation is depth 0, so its damage is depth 1. Damage with no
        // Sprint 133 frame at all (an unrelated graph) starts its own chain at depth 1.
        Optional<AbilityCausation> frame = AbilityCausation.current().map(parent -> parent.generate(request.ability()))
            .orElseGet(() -> Optional.of(new AbilityCausation(UUID.randomUUID(), 1, Optional.of(request.ability()),
                Optional.empty(), Optional.empty())));
        if (frame.isEmpty()) return Damaged.refused(AbilityOutcome.DENIED,
            "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; no damage was dealt");
        if (!actor.isOnline() || actor.isDead())
            return Damaged.refused(AbilityOutcome.STALE, "The attributed player is unavailable");
        if (!targetAvailable(target))
            return Damaged.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The selected living entity is unavailable");
        requireActive();
        EffectInvocation.requireActive();
        double before = target.getHealth();
        var damage = new PendingDamage(target.getUniqueId(), actor.getUniqueId());
        pending.push(damage);
        try {
            AbilityCausation.within(frame.get(), () -> { target.damage(request.amount(), actor); return null; });
        } finally { pending.remove(damage); }
        double lost = before - target.getHealth();
        if (damage.event == null) return lost > 0
            ? Damaged.refused(AbilityOutcome.FAILED, "Health changed without Paper's damage event")
            : Damaged.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "Paper raised no damage event: the target is immune or invulnerable");
        // The dispatched event's final state is what every MONITOR observer saw.
        if (damage.event.isCancelled()) return Damaged.refused(AbilityOutcome.CANCELLED, "Paper's damage event was cancelled");
        if (!(lost > 0)) return Damaged.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "The damage removed no health");
        return Damaged.applied(lost);
    }

    /** Claims the first damage event of an in-flight call before any handler can nest another. */
    @EventHandler(priority = EventPriority.LOWEST)
    public void claim(EntityDamageByEntityEvent event) {
        if (pending.isEmpty()) return;
        UUID target = event.getEntity().getUniqueId();
        UUID damager = event.getDamager().getUniqueId();
        for (var damage : pending) {
            if (damage.event == null && damage.target.equals(target) && damage.actor.equals(damager)) {
                damage.event = event;
                return;
            }
        }
    }

    private boolean targetAvailable(LivingEntity target) {
        return target.isValid() && !target.isDead() && (!(target instanceof Player player) || player.isOnline());
    }

    private void requireActive() {
        if (!serverThread.getAsBoolean() || !active)
            throw new IllegalStateException("Entity effects require the active server thread");
    }
    @Override public void close() { active = false; }

    private static final class PendingDamage {
        final UUID target;
        final UUID actor;
        EntityDamageByEntityEvent event;
        PendingDamage(UUID target, UUID actor) { this.target = target; this.actor = actor; }
    }
}
