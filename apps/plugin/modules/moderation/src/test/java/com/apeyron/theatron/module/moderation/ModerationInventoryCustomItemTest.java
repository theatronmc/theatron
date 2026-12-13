package com.apeyron.theatron.module.moderation;

import com.apeyron.theatron.api.content.ContentProvider;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

final class ModerationInventoryCustomItemTest {
    @Test
    void resolvesActiveContentIdentityForInventoryFrames() {
        ContentProvider content = new ContentProvider() {
            @Override public Set<String> itemKeys() { return Set.of("theatron:ember_sword"); }
            @Override public org.bukkit.inventory.ItemStack createItem(String key, int amount) { throw new UnsupportedOperationException(); }
            @Override public String itemKey(org.bukkit.inventory.ItemStack stack) { return "theatron:ember_sword"; }
        };

        assertEquals("theatron:ember_sword", ModerationRuntime.customItemKey("theatron:ember_sword", content));
    }

    @Test
    void omitsCustomIdentityWhenContentIsUnavailable() {
        assertNull(ModerationRuntime.customItemKey((String) null, null));
        assertNull(ModerationRuntime.customItemKey((org.bukkit.inventory.ItemStack) null, null));
    }
}
