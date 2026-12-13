package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.WorldLocation;
import com.apeyron.theatron.api.world.WorldReadContract;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import org.bukkit.entity.Player;

/** Copies current server-thread state into immutable public values. */
final class WorldReadRuntime implements WorldReadContract, AutoCloseable {
    private final Function<UUID, Player> players;
    private final BooleanSupplier serverThread;
    private boolean active = true;

    WorldReadRuntime(Function<UUID, Player> players, BooleanSupplier serverThread) {
        this.players = Objects.requireNonNull(players);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public Optional<WorldLocation> playerLocation(UUID playerId) {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("World reads require the server thread");
        if (!active) throw new IllegalStateException("World reads are closed");
        var player = playerId == null ? null : players.apply(playerId);
        if (player == null || !player.isOnline()) return Optional.empty();
        var location = player.getLocation();
        var world = location.getWorld();
        if (world == null) return Optional.empty();
        return Optional.of(new WorldLocation(world.getUID(), location.getX(), location.getY(), location.getZ(),
            location.getYaw(), location.getPitch()));
    }

    @Override public void close() { active = false; }
}
