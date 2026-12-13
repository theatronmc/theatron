package com.apeyron.theatron.module.content;

import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Entity;
import org.bukkit.persistence.PersistentDataType;

import java.util.UUID;

/**
 * Reads what retired display placements left in worlds: a persistent {@code ItemDisplay} and {@code Interaction} sharing a
 * placement id, tagged with the placeable's {@code theatron:placed_content_key} or version 1 display furniture's
 * {@code theatron:furniture_content_key}. Nothing places them any more, and no code deletes them on its own.
 */
final class BukkitPlacedDisplay {
    private static final NamespacedKey PLACEMENT_ID = new NamespacedKey("theatron", "placement_id");

    private BukkitPlacedDisplay() {}

    /** Whether an entity of any retired display placement stands within 0.75 of {@code location}. */
    static boolean occupied(Location location) {
        return location.getWorld().getNearbyEntities(location, .75, .75, .75).stream()
            .anyMatch(entity -> entity.getPersistentDataContainer().has(
                PLACEMENT_ID, PersistentDataType.STRING));
    }

    static Placement placement(Entity entity, NamespacedKey contentKey) {
        String resourceKey = entity.getPersistentDataContainer().get(contentKey, PersistentDataType.STRING);
        String placementId = entity.getPersistentDataContainer().get(PLACEMENT_ID, PersistentDataType.STRING);
        if (resourceKey == null || placementId == null) return null;
        try {
            UUID.fromString(placementId);
            return new Placement(resourceKey, placementId);
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    static void remove(Entity source, NamespacedKey contentKey, Placement placement) {
        java.util.Set<Entity> candidates = new java.util.HashSet<>(
            source.getWorld().getNearbyEntities(source.getLocation(), 2, 2, 2));
        candidates.add(source);
        for (Entity candidate : candidates) {
            Placement paired = placement(candidate, contentKey);
            if (paired != null && paired.placementId.equals(placement.placementId)) candidate.remove();
        }
    }

    record Placement(String resourceKey, String placementId) {}
}
