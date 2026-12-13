package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.player.PlayerHealingContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.entity.EntityRegainHealthEvent;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

/** Exact capped healing at the Paper boundary: the delta it reports is the delta it wrote. */
final class PlayerHealingRuntime implements PlayerHealingContract, AutoCloseable {
    private final Function<UUID, Player> players;
    private final BooleanSupplier serverThread;
    private boolean active = true;

    PlayerHealingRuntime(Function<UUID, Player> players, BooleanSupplier serverThread) {
        this.players = Objects.requireNonNull(players);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public EffectOperation<Healing> heal(Request request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(apply(request))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    private Healing apply(Request request) {
        Player player = players.apply(request.playerId());
        if (player == null || !player.isOnline() || player.isDead()) return new Healing(AbilityOutcome.STALE, 0);
        return heal(player, request.amount(), () -> { requireActive(); EffectInvocation.requireActive(); });
    }

    /**
     * The one heal of a player, shared with Player effects' HEAL: capped at maximum health, and judged by
     * Paper's {@code EntityRegainHealthEvent} as vanilla regeneration is. {@code beforeChange} runs just
     * before the write and may refuse it by throwing.
     */
    @SuppressWarnings("deprecation")
    static Healing heal(Player player, double requested, Runnable beforeChange) {
        double health = player.getHealth();
        // Never lowers health, even when maximum health dropped below current health.
        if (!(Math.min(player.getMaxHealth(), health + requested) > health))
            return new Healing(AbilityOutcome.NO_ELIGIBLE_TARGET, 0);
        // Other plugins judge healing through this event, as they do vanilla regeneration: a refusal is
        // DENIED and a changed amount is the amount applied. Their handlers may change the player too.
        var regain = new EntityRegainHealthEvent(player, requested, EntityRegainHealthEvent.RegainReason.CUSTOM);
        Bukkit.getPluginManager().callEvent(regain);
        if (regain.isCancelled()) return new Healing(AbilityOutcome.DENIED, 0);
        if (!player.isOnline() || player.isDead()) return new Healing(AbilityOutcome.STALE, 0);
        health = player.getHealth();
        double amount = regain.getAmount();
        double next = Double.isFinite(amount) && amount > 0 ? Math.min(player.getMaxHealth(), health + amount) : health;
        if (!(next > health)) return new Healing(AbilityOutcome.NO_ELIGIBLE_TARGET, 0);
        beforeChange.run();
        player.setHealth(next);
        return new Healing(AbilityOutcome.APPLIED, next - health);
    }

    private void requireActive() {
        if (!serverThread.getAsBoolean() || !active)
            throw new IllegalStateException("Player healing requires the active server thread");
    }
    @Override public void close() { active = false; }
}
