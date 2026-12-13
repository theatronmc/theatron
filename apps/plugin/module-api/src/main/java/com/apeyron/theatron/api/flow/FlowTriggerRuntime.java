package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.Capability;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import com.apeyron.theatron.api.Registration;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;

public interface FlowTriggerRuntime {
    Capability<FlowTriggerRuntime> CAPABILITY = new Capability<>("theatron:flow-triggers", FlowTriggerRuntime.class);

    void npcRightClick(String ownerKey, String ownerLabel, Player player, Location location);

    /** Any player left-click, whether or not the NPC takes damage. */
    default void npcLeftClick(String ownerKey, String ownerLabel, Player player, Location location) {}

    /** Damage a vulnerable NPC took from a player, directly or through the player's projectile. */
    default void npcDamaged(String ownerKey, String ownerLabel, Player player, Location location) {}

    /** A player entered the owner's proximity radius. */
    default void npcProximity(String ownerKey, String ownerLabel, Player player, Location location) {}

    /** The radius, in blocks, of every NPC owner whose workflow starts on proximity. Polled every second. */
    default Map<String, Integer> npcProximityRadii() { return Map.of(); }

    default Registration onNpcRightClick(Consumer<NpcInteraction> listener) { return () -> {}; }

    /** Semantic interaction detached from Citizens/provider event objects. */
    record NpcInteraction(UUID playerId, String npcKey, String occurrenceId) {
        public NpcInteraction(UUID playerId, String npcKey) {
            // Compatibility callers do not provide an event identity. Give each
            // occurrence a fresh id so repeated interactions are never treated
            // as the same delivery by the global router.
            this(playerId, npcKey, "npc-interaction:" + playerId + ":" + npcKey + ":" + UUID.randomUUID());
        }
    }
}
