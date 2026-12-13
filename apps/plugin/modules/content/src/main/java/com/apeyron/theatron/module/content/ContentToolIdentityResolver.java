package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.Tag;
import org.bukkit.inventory.ItemStack;

import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

/**
 * Read-only {@code theatron:tool-class} answer: what a held stack is as a tool. Server thread only (it reads the live item-tag
 * registry and the stack's data); asked on demand, no listener. A Custom Item whose key the active plan no longer defines reports
 * no key and no class, since {@link ActiveContentRuntime#itemKey} alone cannot tell a live key from a stale one; its native
 * material still counts as that material.
 */
final class ContentToolIdentityResolver {
    private ContentToolIdentityResolver() {}

    static ToolIdentity resolve(ActiveContentRuntime content, ItemStack stack) {
        if (!Bukkit.isPrimaryThread()) {
            throw new IllegalStateException("tool identity must be resolved on the server thread");
        }
        Material material = stack == null ? Material.AIR : stack.getType();
        String nativeMaterial = material.getKey().toString();
        Set<String> nativeItemTags = nativeItemTags(material);

        String key = content.itemKey(stack);
        if (key == null) return new ToolIdentity(Optional.empty(), Optional.empty(), nativeMaterial, nativeItemTags);

        ContentPlan.ItemDefinition definition = content.generation().plan().items().get(key);
        if (definition == null) return new ToolIdentity(Optional.empty(), Optional.empty(), nativeMaterial, nativeItemTags);

        Optional<String> toolClass = definition.capability(ToolClassCapability.class).map(ToolClassCapability::classKey);
        return new ToolIdentity(Optional.of(key), toolClass, nativeMaterial, nativeItemTags);
    }

    private static Set<String> nativeItemTags(Material material) {
        if (!material.isItem() || material.isAir() || material.isLegacy()) return Set.of();
        Set<String> tags = new TreeSet<>();
        for (Tag<Material> tag : Bukkit.getTags(Tag.REGISTRY_ITEMS, Material.class)) {
            if (tag.isTagged(material)) tags.add(tag.getKey().toString());
        }
        return Set.copyOf(tags);
    }
}
