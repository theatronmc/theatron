package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldEffectsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import org.bukkit.Location;
import org.bukkit.Particle;
import org.bukkit.World;

final class WorldEffectsRuntime implements WorldEffectsContract, AutoCloseable {
    private final Function<UUID, World> worlds;
    private final BooleanSupplier serverThread;
    private boolean active = true;
    WorldEffectsRuntime(Function<UUID, World> worlds, BooleanSupplier serverThread) {
        this.worlds = Objects.requireNonNull(worlds); this.serverThread = Objects.requireNonNull(serverThread);
    }
    @Override public EffectOperation<Result> submit(Request request) {
        if (!serverThread.getAsBoolean() || !active) throw new IllegalStateException("World effects are unavailable outside the active server thread");
        Objects.requireNonNull(request);
        try { return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(apply(request))); }
        catch (RuntimeException failure) { return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.failedFuture(failure)); }
    }
    private Result apply(Request request) {
        var position = request.location(); var world = worlds.apply(position.worldId());
        if (world == null) return Result.REJECTED;
        var location = new Location(world, position.x(), position.y(), position.z(), position.yaw(), position.pitch());
        switch (request) {
            case Lightning ignored -> world.strikeLightningEffect(location);
            case Particles effect -> {
                final Particle particle;
                try { particle = Particle.valueOf(effect.particle().toUpperCase(Locale.ROOT)); }
                catch (IllegalArgumentException invalid) { return Result.REJECTED; }
                // Data-bearing particles need a distinct typed request; this operation has no particle data.
                if (particle.getDataType() != Void.class) return Result.REJECTED;
                world.spawnParticle(particle, location, effect.count());
            }
        }
        return Result.APPLIED;
    }
    @Override public void close() { active = false; }
}
