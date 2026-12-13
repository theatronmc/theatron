package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damage;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract.Damaged;
import com.apeyron.theatron.api.world.WorldEntityStrikesContract;
import com.apeyron.theatron.api.world.WorldEntityTargetsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import java.util.EnumMap;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.util.Vector;

/**
 * Shaped strikes and the read-only selection they share. Every hit is World's one confirmed damage
 * path ({@link WorldEntityEffectsRuntime#confirm}), one Paper damage call per selected target.
 */
final class WorldEntityStrikesRuntime implements WorldEntityStrikesContract, WorldEntityTargetsContract,
    com.apeyron.theatron.api.world.WorldEntityDashStrikesContract,
    com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract, AutoCloseable {
    /** Refusals, most serious first, for a strike in which nothing landed. */
    private static final List<AbilityOutcome> REASONS = List.of(AbilityOutcome.FAILED, AbilityOutcome.STALE,
        AbilityOutcome.DENIED, AbilityOutcome.CANCELLED);
    /** Vanilla's knockback lifts a grounded target by at most this much. */
    static final double LIFT = 0.4;
    private final Function<UUID, Player> players;
    private final WorldEntityEffectsRuntime damage;
    private final BooleanSupplier serverThread;
    private boolean active = true;

    WorldEntityStrikesRuntime(Function<UUID, Player> players, WorldEntityEffectsRuntime damage, BooleanSupplier serverThread) {
        this.players = Objects.requireNonNull(players);
        this.damage = Objects.requireNonNull(damage);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public List<UUID> select(Selection selection) {
        requireActive();
        Objects.requireNonNull(selection, "selection");
        Player caster = players.apply(selection.playerId());
        if (!available(caster)) return List.of();
        return WorldTargetSelection.select(caster, selection.shape(), selection.maxTargets()).stream().map(Entity::getUniqueId).toList();
    }

    @Override public EffectOperation<Struck> strike(Strike request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(execute(request, 0, Optional.empty()))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    @Override public EffectOperation<Struck> strike(com.apeyron.theatron.api.world.WorldEntityDashStrikesContract.Request request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(execute(request.strike(), request.dashSpeed(), Optional.empty()))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    @Override public EffectOperation<Struck> strike(com.apeyron.theatron.api.world.WorldEntityFilteredStrikesContract.Request request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(execute(request.strike(), 0, request.excludedTarget()))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    private Struck execute(Strike request, double dashSpeed, Optional<UUID> excludedTarget) {
        Player caster = players.apply(request.playerId());
        if (!available(caster)) return nothing(AbilityOutcome.STALE, "The attributed player is unavailable");
        var current = AbilityCausation.current();
        // Refused before anything is selected, so a strike beyond the cap raises no event at all.
        if (current.isPresent() && current.get().depth() >= AbilityCausation.MAX_DEPTH)
            return nothing(AbilityOutcome.DENIED, "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; nothing was dealt");
        if (dashSpeed > 0) {
            if (caster.isInsideVehicle() || caster.isFlying() || caster.isGliding() || caster.getGameMode() == org.bukkit.GameMode.SPECTATOR) {
                var refused = nothing(AbilityOutcome.DENIED, "Self-dash requires an unmounted player who is not flying or gliding");
                ThrustFeedback.show(caster, request, refused);
                caster.sendMessage("Thrust is unavailable while flying, gliding, or riding a vehicle.");
                return refused;
            }
            double yaw = Math.toRadians(caster.getLocation().getYaw());
            // Native velocity leaves collision handling to Paper; pitch never adds lift or a teleport.
            var velocity = new Vector(-Math.sin(yaw) * dashSpeed, caster.getVelocity().getY(), Math.cos(yaw) * dashSpeed);
            requireActive();
            EffectInvocation.requireActive();
            caster.setVelocity(velocity);
        }
        var targets = WorldTargetSelection.select(caster, request.shape(), request.maxTargets(), excludedTarget);
        if (targets.isEmpty()) {
            var result = nothing(AbilityOutcome.NO_ELIGIBLE_TARGET, "No eligible target in range, angle and line of sight");
            ThrustFeedback.show(caster, request, result);
            ConeFeedback.show(caster, request, result);
            return result;
        }
        // Inside the caller's frame every hit is one level deeper. With none, the strike is its own chain,
        // so all its hits share it, just as a single damage call outside any frame starts its own.
        var frame = current.orElseGet(() -> new AbilityCausation(UUID.randomUUID(), 0, Optional.empty(), Optional.empty(), Optional.empty()));
        var result = AbilityCausation.within(frame, () -> hit(caster, targets, request));
        ThrustFeedback.show(caster, request, result);
        ConeFeedback.show(caster, request, result);
        return result;
    }

    private Struck hit(Player caster, List<LivingEntity> targets, Strike request) {
        int applied = 0;
        int unpushed = 0;
        double dealt = 0;
        var skipped = new EnumMap<AbilityOutcome, Integer>(AbilityOutcome.class);
        for (var target : targets) {
            Damaged result;
            try {
                result = damage.confirm(new Damage(caster.getUniqueId(), target.getUniqueId(), request.amount(), request.ability()));
            } catch (RuntimeException failure) {
                // Before anything landed this fails exactly like one damage call; after, it reports what landed.
                if (applied == 0) throw failure;
                skipped.merge(AbilityOutcome.FAILED, 1, Integer::sum);
                break;
            }
            if (result.outcome() == AbilityOutcome.APPLIED) {
                applied++; dealt += result.dealt().getAsDouble();
                // Only a hit that took health pushes, and only once Paper's damage call has returned, so the
                // knockback vanilla gave that hit cannot overwrite this one.
                if (request.knockback() > 0) {
                    try { push(caster, target, request.knockback()); }
                    catch (RuntimeException failure) {
                        // Revoked authority or a failing Paper call: the hit stands, nothing further is attributed.
                        unpushed++;
                        break;
                    }
                }
            }
            else skipped.merge(result.outcome(), 1, Integer::sum);
            // A caster who is gone is attributed nothing further.
            if (result.outcome() == AbilityOutcome.STALE) break;
        }
        int selected = targets.size();
        int unattempted = selected - applied - skipped.values().stream().mapToInt(Integer::intValue).sum();
        String detail = "Damaged " + applied + " of " + selected + " selected targets"
            + (skipped.isEmpty() ? "" : "; " + skipped.entrySet().stream().map(entry -> entry.getKey().code() + " " + entry.getValue())
                .collect(Collectors.joining(", ")))
            + (unpushed > 0 ? "; not pushed " + unpushed : "")
            + (unattempted > 0 ? "; not attempted " + unattempted : "");
        if (applied > 0) return new Struck(applied == selected ? AbilityOutcome.APPLIED : AbilityOutcome.PARTIAL,
            selected, applied, OptionalDouble.of(dealt), detail);
        var reason = REASONS.stream().filter(skipped::containsKey).findFirst().orElse(AbilityOutcome.NO_ELIGIBLE_TARGET);
        return new Struck(reason, selected, 0, OptionalDouble.empty(), detail);
    }

    /**
     * Along the caster's view, flattened; looking straight up or down, straight away from the caster. The
     * lift is vanilla's for a grounded target. It replaces the target's velocity, like World's entity
     * knockback: knockback resistance does not apply and no knockback event is raised, but only a target
     * whose damage event survived is pushed at all.
     */
    private void push(Player caster, LivingEntity target, double strength) {
        if (!target.isValid() || target.isDead()) return;
        Vector direction = caster.getEyeLocation().getDirection().setY(0);
        if (direction.lengthSquared() < 1e-6) direction = target.getLocation().toVector().subtract(caster.getLocation().toVector()).setY(0);
        Vector velocity = direction.lengthSquared() < 1e-6 ? new Vector() : direction.normalize().multiply(strength);
        velocity.setY(Math.min(LIFT, strength));
        requireActive();
        EffectInvocation.requireActive();
        target.setVelocity(velocity);
    }

    private static Struck nothing(AbilityOutcome outcome, String detail) {
        return new Struck(outcome, 0, 0, OptionalDouble.empty(), detail);
    }

    private static boolean available(Player player) {
        return player != null && player.isOnline() && !player.isDead();
    }

    private void requireActive() {
        if (!serverThread.getAsBoolean() || !active)
            throw new IllegalStateException("Entity strikes require the active server thread");
    }
    @Override public void close() { active = false; }
}
