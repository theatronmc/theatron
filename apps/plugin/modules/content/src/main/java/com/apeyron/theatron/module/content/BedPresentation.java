package com.apeyron.theatron.module.content;

import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Player;

/**
 * How a player lying on a furniture bed is shown: to themselves (the camera laid down, the "Leave Bed" screen) and to every player
 * tracking them. Presentation only: the server never thinks the player sleeps, so nothing here changes the world. Server thread,
 * except that an implementation may watch the client's "Leave Bed" off it and hand it back on the server thread. The one
 * implementation is {@link PacketEventsBedPresentation}, the only PacketEvents-aware code of Content; tests use a double.
 */
interface BedPresentation extends AutoCloseable {
    /** The player, already standing at the bed cell, is shown lying there with their head toward {@code headFacing}. */
    void lie(Player sleeper, Block cell, BlockFace headFacing);

    /** A player who started tracking {@code sleeper} (joined, walked into range) is shown them lying, as the others are. */
    void show(Player viewer, Player sleeper);

    /** The sleeper, and everyone tracking them, see them standing again, and the cell as it really is. */
    void rise(Player sleeper);

    /** Stops watching clients; everyone was shown rising first. */
    @Override void close();
}
