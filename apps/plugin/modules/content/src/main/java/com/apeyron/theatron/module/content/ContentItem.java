package com.apeyron.theatron.module.content;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.bukkit.Material;
import org.bukkit.inventory.ItemFlag;

record ContentItem(
    String id,
    Material material,
    String displayName,
    boolean generateModel,
    String model,
    String parentModel,
    List<String> textures,
    Integer configuredModelData,
    List<String> lore,
    Set<ItemFlag> flags,
    Map<String, Integer> enchantments,
    boolean unbreakable,
    Integer maxStackSize,
    Integer maxDamage,
    Integer potionColor,
    List<PotionSpec> potionEffects,
    boolean customBlock,
    boolean furniture,
    Map<String, Map<String, Object>> mechanics,
    List<AttributeSpec> attributes,
    List<PersistentSpec> persistentData,
    Map<String, Object> components,
    Map<String, String> textureLayers
) {
    ContentItem(String id, Material material, String displayName, boolean generateModel,
                String model, String parentModel, List<String> textures, Integer configuredModelData) {
        this(id, material, displayName, generateModel, model, parentModel, textures, configuredModelData,
            List.of(), Set.of(), Map.of(), false, null, null, null, List.of(), false, false, Map.of(),
            List.of(), List.of(), Map.of(), Map.of());
    }

    record PotionSpec(String type, int duration, int amplifier, boolean ambient,
                      boolean particles, boolean icon) {}
    record AttributeSpec(String attribute, double amount, int operation, String slot) {}
    record PersistentSpec(String key, String type, Object value) {}
}
