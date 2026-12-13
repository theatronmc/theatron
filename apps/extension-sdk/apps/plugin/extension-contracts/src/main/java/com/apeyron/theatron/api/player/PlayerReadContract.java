package com.apeyron.theatron.api.player;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.UUID;

/** Current synchronous player reads; no retained Paper handles or mutation. */
public interface PlayerReadContract extends ReadOnlyModuleContract {
    /** 2.1 adds the player's name, the typed value an Item Command names a player by (ADR-0138). */
    String VERSION = "2.1.0";
    Capability<PlayerReadContract> CAPABILITY = new Capability<>("theatron:player-queries", PlayerReadContract.class);

    /**
     * Reads the exact permission string (nonblank, at most 128 characters), without normalization.
     * Invalid arguments throw IllegalArgumentException before Paper access. Unavailable players,
     * closed providers and calls outside the server thread throw IllegalStateException.
     * Retirement during the permission callback invalidates the result; it never becomes false.
     */
    boolean hasPermission(UUID playerId, String permission);

    /**
     * Current raw health, including zero for dead-but-online players; not a percentage.
     * Null player IDs throw IllegalArgumentException before Paper access. Unavailable players,
     * closed providers and wrong-thread calls throw IllegalStateException, including retirement
     * during the Paper read. Provider failures propagate rather than becoming zero.
     */
    double health(UUID playerId);

    /**
     * The player's current profile name, never blank. Null player IDs throw IllegalArgumentException
     * before Paper access; unavailable players, closed providers and wrong-thread calls throw
     * IllegalStateException, as {@link #health(UUID)} does.
     */
    String name(UUID playerId);
}
