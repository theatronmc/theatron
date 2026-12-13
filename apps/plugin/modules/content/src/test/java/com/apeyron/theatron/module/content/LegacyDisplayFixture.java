package com.apeyron.theatron.module.content;

import org.bukkit.Location;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Interaction;
import org.bukkit.entity.ItemDisplay;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;

import java.util.List;
import java.util.UUID;

/**
 * What a retired display placement left in a world, spawned the way the deleted code spawned it: a persistent {@code ItemDisplay}
 * and a 1×1 {@code Interaction} at one centre, both tagged with its content key and one placement id. The placeable used
 * {@link BukkitLegacyPlaceableRemover#CONTENT_KEY}, version 1 display furniture {@link #FURNITURE_KEY}.
 */
final class LegacyDisplayFixture {
    static final NamespacedKey FURNITURE_KEY = new NamespacedKey("theatron", "furniture_content_key");
    static final NamespacedKey PLACEMENT_ID = new NamespacedKey("theatron", "placement_id");

    private LegacyDisplayFixture() {}

    /** Its display, then its hitbox. */
    static List<Entity> stage(Location centre, ItemStack shown, NamespacedKey contentKey, String resourceKey) {
        String placementId = UUID.randomUUID().toString();
        ItemDisplay display = centre.getWorld().spawn(centre.clone(), ItemDisplay.class, entity -> {
            entity.setPersistent(true);
            entity.setItemStack(shown);
            entity.setItemDisplayTransform(ItemDisplay.ItemDisplayTransform.FIXED);
            tag(entity, contentKey, resourceKey, placementId);
        });
        Interaction hitbox = centre.getWorld().spawn(centre.clone(), Interaction.class, entity -> {
            entity.setPersistent(true);
            entity.setInteractionWidth(1);
            entity.setInteractionHeight(1);
            entity.setResponsive(true);
            tag(entity, contentKey, resourceKey, placementId);
        });
        return List.of(display, hitbox);
    }

    private static void tag(Entity entity, NamespacedKey contentKey, String resourceKey, String placementId) {
        entity.getPersistentDataContainer().set(contentKey, PersistentDataType.STRING, resourceKey);
        entity.getPersistentDataContainer().set(PLACEMENT_ID, PersistentDataType.STRING, placementId);
    }
}
