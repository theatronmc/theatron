package com.apeyron.theatron.module.content;

import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ContentBackpackStateStoreTest {
    @Test
    void recordsRequireCanonicalExplicitResourceKeys() {
        ContentBackpackStateStore.BackpackState state =
            new ContentBackpackStateStore.BackpackState("theatron:backpack", new ItemStack[0], 0L, 0);

        assertEquals("theatron:backpack", state.itemKey());
        assertThrows(IllegalArgumentException.class,
            () -> new ContentBackpackStateStore.BackpackState("backpack", new ItemStack[0], 0L, 0));
        assertThrows(IllegalArgumentException.class,
            () -> new ContentBackpackStateStore.BackpackState("Theatron:backpack", new ItemStack[0], 0L, 0));
        assertThrows(IllegalArgumentException.class,
            () -> new ContentBackpackStateStore.BackpackState(".bad:key", new ItemStack[0], 0L, 0));
        assertThrows(IllegalArgumentException.class,
            () -> new ContentBackpackStateStore.BackpackState("a".repeat(33) + ":key", new ItemStack[0], 0L, 0));
        assertThrows(IllegalArgumentException.class,
            () -> new ContentBackpackStateStore.BackpackState("theatron:" + "a".repeat(97), new ItemStack[0], 0L, 0));
    }
}
