package com.apeyron.theatron.module.citizens;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Who stands inside each NPC's proximity radius. An entry is reported once; leaving re-arms it.
 * Fed plain positions so the entry rule is provable without a server.
 */
final class NpcProximityTracker {
    record Position(String world, double x, double y, double z) {
        boolean within(Position other, double radius) {
            double dx = x - other.x, dy = y - other.y, dz = z - other.z;
            return world.equals(other.world) && dx * dx + dy * dy + dz * dz <= radius * radius;
        }
    }

    private final Map<String, Set<UUID>> inside = new HashMap<>();

    /**
     * Records who is inside {@code npcKey}'s radius now and returns those who were not on its last
     * update. A player missing from {@code players} (offline, skipped) counts as outside.
     */
    Set<UUID> update(String npcKey, Position center, double radius, Map<UUID, Position> players) {
        Set<UUID> current = new HashSet<>();
        players.forEach((player, position) -> { if (center.within(position, radius)) current.add(player); });
        Set<UUID> entered = new HashSet<>(current);
        entered.removeAll(inside.getOrDefault(npcKey, Set.of()));
        if (current.isEmpty()) inside.remove(npcKey); else inside.put(npcKey, current);
        return entered;
    }

    /** Drops every NPC that is no longer observed, so its next entries are reported again. */
    void retain(Set<String> npcKeys) { inside.keySet().retainAll(npcKeys); }

    void clear() { inside.clear(); }
}
