package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.content.ContentProvider;
import com.google.gson.JsonParser;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.Test;

import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionItemUseRestrictionTest {
    @Test
    void denyListRejectsOnlyItemsPresentInTheArray() {
        var config = JsonParser.parseString("""
            {"mode":"deny-list","items":["minecraft:bow","minecraft:crossbow"]}
            """).getAsJsonObject();

        assertTrue(RegionRuntime.restrictionDenies(config, "minecraft:bow"));
        assertFalse(RegionRuntime.restrictionDenies(config, "minecraft:apple"));
    }

    @Test
    void allowListRejectsItemsMissingFromTheArray() {
        var config = JsonParser.parseString("""
            {"mode":"allow-list","items":["minecraft:apple"]}
            """).getAsJsonObject();

        assertFalse(RegionRuntime.restrictionDenies(config, "minecraft:apple"));
        assertTrue(RegionRuntime.restrictionDenies(config, "minecraft:bow"));
    }

    @Test
    void removedCommaStringIsNotReadAsAList() {
        var config = JsonParser.parseString("""
            {"mode":"deny-list","items":"minecraft:bow, minecraft:crossbow"}
            """).getAsJsonObject();

        assertFalse(RegionRuntime.restrictionDenies(config, "minecraft:bow"));
    }

    @Test
    void customTheatronItemsUseTheSamePortableKeyAsTheEditor() {
        var config = JsonParser.parseString("""
            {"mode":"deny-list","items":["theatron:magic_wand"]}
            """).getAsJsonObject();

        assertTrue(RegionRuntime.restrictionDenies(config, "theatron:magic_wand"));
    }

    @Test
    void rewardsDelegateEveryCustomNamespaceToTheContentProvider() {
        AtomicReference<String> requested = new AtomicReference<>();
        ContentProvider provider = new ContentProvider() {
            @Override public Set<String> itemKeys() { return Set.of("museum:relic"); }
            @Override public ItemStack createItem(String key, int amount) { requested.set(key); return null; }
            @Override public String itemKey(ItemStack stack) { return null; }
        };

        assertNull(RegionRuntime.createItem(provider, "museum:relic", 1));
        assertEquals("museum:relic", requested.get());
    }
}

