package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Immutable primary-thread snapshot used during Bukkit-free off-thread preparation. */
final class BukkitRecipeTagResolver implements RecipeTagResolver {
    private final Map<String, List<String>> itemTags;
    private final Map<String, List<String>> blockTags;

    BukkitRecipeTagResolver() {
        this(new TagLookup() {
            @Override public Iterable<Tag<Material>> items() {
                requirePrimaryThread();
                return Bukkit.getTags(Tag.REGISTRY_ITEMS, Material.class);
            }
            @Override public Iterable<Tag<Material>> blocks() {
                requirePrimaryThread();
                return Bukkit.getTags(Tag.REGISTRY_BLOCKS, Material.class);
            }
        });
    }

    BukkitRecipeTagResolver(TagLookup tags) {
        java.util.Objects.requireNonNull(tags, "tag lookup");
        itemTags = snapshot(tags.items(), true);
        blockTags = snapshot(tags.blocks(), false);
    }

    @Override
    public List<String> resolve(String tag) {
        NamespacedKey key = NamespacedKey.fromString(tag);
        if (key == null) return List.of();
        return itemTags.getOrDefault(key.toString(), List.of());
    }

    @Override
    public List<String> resolveSupportBlocks(String tag) {
        NamespacedKey key = NamespacedKey.fromString(tag);
        if (key == null) return List.of();
        return blockTags.getOrDefault(key.toString(), List.of());
    }

    private static Map<String, List<String>> snapshot(Iterable<Tag<Material>> source, boolean items) {
        Map<String, List<String>> snapshot = new LinkedHashMap<>();
        for (Tag<Material> tag : source) {
            List<String> materials = tag.getValues().stream()
                .filter(material -> !material.isAir() && !material.isLegacy())
                .filter(material -> items ? material.isItem() : material.isBlock())
                .map(material -> material.getKey().toString())
                .sorted()
                .toList();
            snapshot.put(tag.getKey().toString(), materials);
        }
        return Map.copyOf(snapshot);
    }

    private static void requirePrimaryThread() {
        if (!Bukkit.isPrimaryThread()) {
            throw new IllegalStateException("Bukkit tag registries must be snapshotted on the primary thread");
        }
    }

    interface TagLookup {
        Iterable<Tag<Material>> items();
        Iterable<Tag<Material>> blocks();
    }
}
