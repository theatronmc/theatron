package com.apeyron.theatron.api.conversation;

import java.util.Optional;
import java.util.UUID;

/** Live, provider-neutral position used to bind a conversation to an NPC-like subject. */
public interface ConversationAnchor {
    String id();
    Optional<Position> position();

    record Position(UUID worldId, double x, double y, double z) {
        /** Where an entity or a player stands. */
        public static Position of(org.bukkit.Location location) {
            return new Position(location.getWorld().getUID(), location.getX(), location.getY(), location.getZ());
        }

        public double distanceSquared(Position other) {
            if (!worldId.equals(other.worldId)) return Double.POSITIVE_INFINITY;
            double dx = x - other.x;
            double dy = y - other.y;
            double dz = z - other.z;
            return dx * dx + dy * dy + dz * dz;
        }
    }
}
