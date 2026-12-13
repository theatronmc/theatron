package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldLightningContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.DoubleSupplier;
import java.util.function.Function;
import org.bukkit.FluidCollisionMode;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.LightningStrike;
import org.bukkit.entity.Player;

/**
 * Lightning for abilities. The point is resolved when the strike happens; strikes are spread around it
 * uniformly within the configured radius, each from the original point. A damaging strike is the vanilla
 * bolt with the player as its cause, so kill credit is the player's and Paper's lightning, ignition and
 * damage events carry every protection decision; a strike another plugin cancels never stands.
 */
final class WorldLightningRuntime implements WorldLightningContract, AutoCloseable {
    private final Function<UUID, Player> players;
    private final BooleanSupplier serverThread;
    private final DoubleSupplier random;
    private boolean active = true;

    WorldLightningRuntime(Function<UUID, Player> players, BooleanSupplier serverThread, DoubleSupplier random) {
        this.players = Objects.requireNonNull(players);
        this.serverThread = Objects.requireNonNull(serverThread);
        this.random = Objects.requireNonNull(random);
    }

    @Override public EffectOperation<Struck> strike(Strike request) {
        requireActive();
        Objects.requireNonNull(request, "request");
        UUID operation = UUID.randomUUID();
        try { return new EffectOperation<>(operation, CompletableFuture.completedFuture(apply(request))); }
        catch (RuntimeException failure) { return new EffectOperation<>(operation, CompletableFuture.failedFuture(failure)); }
    }

    private Struck apply(Strike request) {
        Player player = players.apply(request.playerId());
        if (player == null || !player.isOnline() || player.isDead())
            return Struck.refused(AbilityOutcome.STALE, "The player is unavailable");
        // Work admitted by a native observation is depth 0, so its strikes are depth 1; with no frame at
        // all the strike starts its own chain, as damage does.
        Optional<AbilityCausation> frame = AbilityCausation.current().map(parent -> parent.generate(request.ability()))
            .orElseGet(() -> Optional.of(new AbilityCausation(UUID.randomUUID(), 1, Optional.of(request.ability()),
                Optional.empty(), Optional.empty())));
        if (frame.isEmpty()) return Struck.refused(AbilityOutcome.DENIED,
            "Recursion depth would exceed " + AbilityCausation.MAX_DEPTH + "; nothing was struck");
        World world = player.getWorld();
        Location eye = player.getEyeLocation();
        var hit = world.rayTraceBlocks(eye, eye.getDirection(), request.range(), FluidCollisionMode.NEVER, true);
        if (hit == null || hit.getHitBlock() == null)
            return Struck.refused(AbilityOutcome.NO_ELIGIBLE_TARGET, "No block within range to strike");
        var point = hit.getHitPosition();
        requireActive();
        EffectInvocation.requireActive();
        int landed = 0;
        for (int index = 0; index < request.strikes(); index++) {
            double angle = random.getAsDouble() * Math.PI * 2;
            double distance = request.spread() * Math.sqrt(random.getAsDouble());
            Location at = new Location(world, point.getX() + Math.cos(angle) * distance, point.getY(),
                point.getZ() + Math.sin(angle) * distance);
            if (!world.isChunkLoaded(at.getBlockX() >> 4, at.getBlockZ() >> 4)) continue;
            LightningStrike strike = AbilityCausation.within(frame.get(), () -> {
                if (!request.damaging()) return world.strikeLightningEffect(at);
                LightningStrike bolt = world.strikeLightning(at);
                if (bolt != null) bolt.setCausingPlayer(player);
                return bolt;
            });
            if (strike != null && strike.isValid()) landed++;
        }
        if (landed == request.strikes()) return new Struck(AbilityOutcome.APPLIED, landed, "applied");
        if (landed > 0) return new Struck(AbilityOutcome.PARTIAL, landed, "Some strikes were cancelled or fell in unloaded chunks");
        return Struck.refused(AbilityOutcome.CANCELLED, "Every strike was cancelled or fell in an unloaded chunk");
    }

    private void requireActive() {
        if (!serverThread.getAsBoolean() || !active)
            throw new IllegalStateException("World strikes require the active server thread");
    }

    @Override public void close() { active = false; }
}
