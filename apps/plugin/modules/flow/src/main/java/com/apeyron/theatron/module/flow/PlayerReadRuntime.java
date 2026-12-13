package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.player.PlayerReadContract;
import org.bukkit.entity.Player;
import java.util.UUID;
import java.util.Objects;
import java.util.function.BooleanSupplier;
import java.util.function.Function;

/** Synchronous Player reads with no cached Paper state or retained player handles. */
final class PlayerReadRuntime implements PlayerReadContract, AutoCloseable {
    private final Function<UUID, Player> players;
    private final BooleanSupplier serverThread;
    private boolean closed;

    PlayerReadRuntime(Function<UUID, Player> players, BooleanSupplier serverThread) {
        this.players = Objects.requireNonNull(players);
        this.serverThread = Objects.requireNonNull(serverThread);
    }

    @Override public boolean hasPermission(UUID playerId, String permission) {
        if (playerId == null || permission == null || permission.isBlank() || permission.length() > 128)
            throw new IllegalArgumentException("Invalid player permission query");
        return read(playerId, player -> player.hasPermission(permission));
    }

    @Override public double health(UUID playerId) {
        if (playerId == null) throw new IllegalArgumentException("Invalid player health query");
        return read(playerId, Player::getHealth);
    }

    @Override public String name(UUID playerId) {
        if (playerId == null) throw new IllegalArgumentException("Invalid player name query");
        return read(playerId, Player::getName);
    }

    private <T> T read(UUID playerId, Function<Player, T> query) {
        requireActive();
        Player player = players.apply(playerId);
        if (player == null || !player.isOnline()) throw new IllegalStateException("Player unavailable");
        T result = query.apply(player);
        requireActive();
        if (!player.isOnline()) throw new IllegalStateException("Player unavailable");
        return result;
    }

    private void requireActive() {
        if (!serverThread.getAsBoolean()) throw new IllegalStateException("Player reads require the server thread");
        if (closed) throw new IllegalStateException("Player reads are closed");
    }

    @Override public void close() { closed = true; }
}
