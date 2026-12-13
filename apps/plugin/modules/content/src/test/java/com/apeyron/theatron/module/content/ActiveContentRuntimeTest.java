package com.apeyron.theatron.module.content;

import org.bukkit.Material;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.IdentityHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ActiveContentRuntimeTest {
    @BeforeEach
    void setUp() {
        MockBukkit.mock();
    }

    @AfterEach
    void tearDown() {
        MockBukkit.unmock();
    }

    @Test
    void exposesOnlyCompleteNamespacedKeysAndSwapsOneImmutablePlan() throws Exception {
        FakeItemFactory factory = new FakeItemFactory();
        ContentPlan first = ContentRuntimeFixture.plan();
        ActiveContentRuntime runtime = new ActiveContentRuntime(factory, first);

        assertEquals("acq_R7m2kP9", runtime.activeDeploymentId());
        ItemStack stack = runtime.createItem("theatron:lightning_sword", 2);

        assertEquals("theatron:lightning_sword", runtime.itemKey(stack));
        assertEquals(2, stack.getAmount());
        assertEquals(first.items().keySet(), runtime.itemKeys());
        assertThrows(IllegalArgumentException.class, () -> runtime.createItem("lightning_sword", 1));

        ContentPlan empty = ContentPlan.empty("acq_replacement", first.presentationInputHash());
        assertEquals(first, runtime.activate(empty));
        assertEquals("acq_replacement", runtime.activeDeploymentId());
        assertEquals(java.util.Set.of(), runtime.itemKeys());
        assertEquals("theatron:lightning_sword", runtime.itemKey(stack));

        runtime.close();
        runtime.close();
        assertEquals(java.util.Set.of(), runtime.itemKeys());
        assertEquals("acq_replacement", runtime.activeDeploymentId());
        assertNull(runtime.itemKey(null));
    }

    private static final class FakeItemFactory implements ContentItemFactory {
        private final Map<ItemStack, String> keys = new IdentityHashMap<>();

        @Override
        public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
            ItemStack stack = new ItemStack(Material.PAPER, amount);
            keys.put(stack, definition.key());
            return stack;
        }

        @Override
        public String itemKey(ItemStack stack) {
            return keys.get(stack);
        }
    }
}
