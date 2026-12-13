package com.apeyron.theatron.module.citizens;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import org.bukkit.entity.EntityType;
import org.junit.jupiter.api.Test;

final class CitizensEntityTypesTest {
    @Test
    void playerIsSupportedEvenThoughBukkitDoesNotSpawnRealPlayers() {
        assertTrue(CitizensEntityTypes.supports(EntityType.PLAYER));
    }

    @Test
    void everyAcceptedTypeIsLivingAndInTheCertifiedCatalog() {
        var accepted = java.util.Arrays.stream(EntityType.values())
            .filter(CitizensEntityTypes::supports)
            .toList();

        assertFalse(accepted.isEmpty());
        assertTrue(accepted.stream().allMatch(type -> type == EntityType.PLAYER
            || (type.isAlive() && type != EntityType.ARMOR_STAND)));
        assertTrue(accepted.stream().allMatch(NpcEntityTypeCatalog::contains));
    }

    @Test
    void rejectsNonLivingSpawnableAndDisplayEntities() {
        assertFalse(CitizensEntityTypes.supports(EntityType.ARMOR_STAND));
        assertFalse(CitizensEntityTypes.supports(EntityType.ITEM_DISPLAY));
        assertFalse(CitizensEntityTypes.supports(EntityType.TEXT_DISPLAY));
        assertFalse(CitizensEntityTypes.supports(EntityType.BLOCK_DISPLAY));
        assertFalse(CitizensEntityTypes.supports(EntityType.MINECART));
        assertFalse(CitizensEntityTypes.supports(EntityType.ARROW));
        assertFalse(CitizensEntityTypes.supports(EntityType.ITEM));
    }

    @Test
    void explainsWhyLegacyNonLivingValuesAreRejected() {
        assertTrue(CitizensEntityTypes.rejectionReason(EntityType.ARMOR_STAND, "minecraft:armor_stand")
            .contains("non è un essere vivente"));
    }
}
