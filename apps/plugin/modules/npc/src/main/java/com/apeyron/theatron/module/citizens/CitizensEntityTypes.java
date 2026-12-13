package com.apeyron.theatron.module.citizens;

import org.bukkit.entity.EntityType;

/** Provider-specific living-type gate, pinned to the shared Paper 1.21.4 catalog. */
final class CitizensEntityTypes {
    private CitizensEntityTypes() {}

    static boolean supports(EntityType type) {
        return type != null
            && (type == EntityType.PLAYER || (type.isAlive() && type != EntityType.ARMOR_STAND))
            && NpcEntityTypeCatalog.contains(type);
    }

    static String rejectionReason(EntityType type, String requestedKey) {
        if (type == null) return "Tipo entity sconosciuto per Paper 1.21.4: " + requestedKey;
        if (type == EntityType.ARMOR_STAND || !type.isAlive()) {
            return "Il tipo " + requestedKey + " non è un essere vivente e non può essere usato come NPC";
        }
        return "Il tipo " + requestedKey + " non appartiene al catalogo NPC certificato "
            + NpcEntityTypeCatalog.version();
    }
}
