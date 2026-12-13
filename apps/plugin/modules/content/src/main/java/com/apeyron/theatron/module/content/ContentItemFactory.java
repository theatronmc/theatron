package com.apeyron.theatron.module.content;

import org.bukkit.inventory.ItemStack;

/** Exact-target item construction boundary for immutable Content definitions. */
interface ContentItemFactory {
    ItemStack create(ContentPlan.ItemDefinition definition, int amount);

    default ItemStack create(ContentPlan plan, ContentPlan.ItemDefinition definition, int amount) {
        return create(definition, amount);
    }

    String itemKey(ItemStack stack);

    /**
     * Storage-open models (ADR-0142): a placed furniture's display item showing its storage open, or closed. The same on every
     * lane ({@link FurnitureDisplayModel}); a test factory replaces it where its server has no custom model data component.
     */
    default ItemStack furnitureDisplay(ItemStack shown, boolean storageOpen) {
        return FurnitureDisplayModel.withStorageOpen(shown, storageOpen);
    }
}
