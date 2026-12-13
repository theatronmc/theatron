package com.apeyron.theatron.module.content;

import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;

import java.util.List;

/**
 * Storage-open models (ADR-0142): while a player has a furniture's storage open, its display item carries
 * {@link #STORAGE_OPEN_STRING} as its only {@code custom_model_data} string, and the resource pack's selector shows the
 * Item's storage-open model; without it the pack falls back to the base (closed) model. Bukkit's custom model data component
 * API is the same on every lane from 1.21.4, so this lives in the shared source (ADR-0134 §3).
 */
final class FurnitureDisplayModel {
    /** Pinned to shared-types' {@code fixtures/item-presentation-variants/contract.json} by {@code FurnitureDisplayModelTest}. */
    static final String STORAGE_OPEN_STRING = "theatron:furniture_storage_open";

    private FurnitureDisplayModel() {}

    /** {@code shown} itself when it already says so, else a changed copy; floats, flags and colors are left as they are. */
    static ItemStack withStorageOpen(ItemStack shown, boolean open) {
        List<String> strings = open ? List.of(STORAGE_OPEN_STRING) : List.of();
        ItemMeta meta = shown.getItemMeta();
        var model = meta.getCustomModelDataComponent();
        if (model.getStrings().equals(strings)) return shown;
        model.setStrings(strings);
        meta.setCustomModelDataComponent(model);
        ItemStack changed = shown.clone();
        changed.setItemMeta(meta);
        return changed;
    }
}
