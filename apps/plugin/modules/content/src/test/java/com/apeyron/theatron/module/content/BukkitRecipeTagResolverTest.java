package com.apeyron.theatron.module.content;

import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.Set;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
final class BukkitRecipeTagResolverTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void keepsRecipeItemAndSupportFilterBlockTagDomainsSeparate() {
        NamespacedKey key = new NamespacedKey("minecraft", "shared_test");
        Tag<Material> itemTag = tag(Material.PAPER);
        Tag<Material> blockTag = tag(Material.PISTON_HEAD, Material.STONE);
        BukkitRecipeTagResolver resolver = new BukkitRecipeTagResolver(new BukkitRecipeTagResolver.TagLookup() {
            @Override public Iterable<Tag<Material>> items() { return java.util.List.of(itemTag); }
            @Override public Iterable<Tag<Material>> blocks() { return java.util.List.of(blockTag); }
        });

        CompletableFuture<Void> preparedOffThread = CompletableFuture.runAsync(() -> {
            assertEquals(java.util.List.of("minecraft:paper"), resolver.resolve(key.toString()));
            assertEquals(java.util.List.of("minecraft:piston_head", "minecraft:stone"),
                resolver.resolveSupportBlocks(key.toString()));
        });
        preparedOffThread.join();
    }

    private static Tag<Material> tag(Material... materials) {
        Set<Material> values = Set.of(materials);
        return new Tag<>() {
            @Override public boolean isTagged(Material item) { return values.contains(item); }
            @Override public Set<Material> getValues() { return values; }
            @Override public NamespacedKey getKey() {
                return new NamespacedKey("minecraft", "shared_test");
            }
        };
    }
}
