package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Tag;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@code theatron:tool-class} read (Sprint 134 Ticket 02): every case Ticket 03's break rules need
 * from a held stack. MockBukkit 1.21.4 loads no vanilla item tags, so the native-tag case stages its
 * own; MockBukkit 26.2 already has the real ones, so that case never assumes one is absent there.
 */
final class ContentToolIdentityResolverTest {
    private static ServerMock server;

    @BeforeAll static void startServer() { server = MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void anEmptyHandReportsAirWithNoKeyOrClass() throws Exception {
        ActiveContentRuntime content = new ActiveContentRuntime(StatefulContentFixture.items(), StatefulContentFixture.plan(
            new ToolClassCapability(ToolClassCapability.ID, "theatron:excavator")));

        ToolIdentity identity = ContentToolIdentityResolver.resolve(content, new ItemStack(Material.AIR));

        assertTrue(identity.itemKey().isEmpty());
        assertTrue(identity.toolClass().isEmpty());
        assertEquals("minecraft:air", identity.nativeMaterial());
        assertTrue(identity.nativeItemTags().isEmpty());
    }

    @Test
    void aVanillaToolReportsItsMaterialWithNoCustomIdentity() throws Exception {
        ActiveContentRuntime content = new ActiveContentRuntime(StatefulContentFixture.items(), StatefulContentFixture.plan(
            new ToolClassCapability(ToolClassCapability.ID, "theatron:excavator")));

        ToolIdentity identity = ContentToolIdentityResolver.resolve(content, new ItemStack(Material.DIAMOND_PICKAXE));

        assertTrue(identity.itemKey().isEmpty(), "a vanilla tool carries no Content key");
        assertTrue(identity.toolClass().isEmpty());
        assertEquals("minecraft:diamond_pickaxe", identity.nativeMaterial());
    }

    @Test
    void aClassifiedCustomItemReportsItsKeyClassAndNativeMaterial() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(new ToolClassCapability(ToolClassCapability.ID, "theatron:excavator"));
        ActiveContentRuntime content = new ActiveContentRuntime(StatefulContentFixture.items(), plan);
        ItemStack stack = StatefulContentFixture.items().create(plan.items().get("theatron:lightning_sword"), 1);

        ToolIdentity identity = ContentToolIdentityResolver.resolve(content, stack);

        assertEquals("theatron:lightning_sword", identity.itemKey().orElseThrow());
        assertEquals("theatron:excavator", identity.toolClass().orElseThrow());
        assertEquals("minecraft:paper", identity.nativeMaterial());
    }

    @Test
    void anUnclassifiedCustomItemReportsItsKeyWithNoClass() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(new ContentPlan.SoulboundCapability("theatron:soulbound", 0));
        ActiveContentRuntime content = new ActiveContentRuntime(StatefulContentFixture.items(), plan);
        ItemStack stack = StatefulContentFixture.items().create(plan.items().get("theatron:lightning_sword"), 1);

        ToolIdentity identity = ContentToolIdentityResolver.resolve(content, stack);

        assertEquals("theatron:lightning_sword", identity.itemKey().orElseThrow());
        assertTrue(identity.toolClass().isEmpty(), "this Item declares no tool class");
    }

    @Test
    void aRetiredOrIncompatibleCustomItemHasNoKeyOrClassButKeepsItsNativeMaterial() throws Exception {
        ContentPlan published = StatefulContentFixture.plan(new ToolClassCapability(ToolClassCapability.ID, "theatron:excavator"));
        ContentItemFactory factory = StatefulContentFixture.items();
        ItemStack stack = factory.create(published.items().get("theatron:lightning_sword"), 1);
        // A later generation retired the definition: the active plan no longer carries this key.
        ActiveContentRuntime content = new ActiveContentRuntime(factory, ContentPlan.empty(published.presentationInputHash()));

        ToolIdentity identity = ContentToolIdentityResolver.resolve(content, stack);

        assertTrue(identity.itemKey().isEmpty(), "a retired definition leaves no active key");
        assertTrue(identity.toolClass().isEmpty());
        assertEquals("minecraft:paper", identity.nativeMaterial(), "the stack is still physically paper");
    }

    @Test
    void nativeItemTagsReflectTheTargetsOwnRegistry() throws Exception {
        NamespacedKey pickaxes = NamespacedKey.minecraft("pickaxes");
        if (Bukkit.getTag(Tag.REGISTRY_ITEMS, pickaxes, Material.class) == null) {
            // MockBukkit 1.21.4 loads no vanilla item tags; MockBukkit 26.2 already carries this one.
            server.createMaterialTag(pickaxes, Tag.REGISTRY_ITEMS, Material.DIAMOND_PICKAXE);
        }
        ActiveContentRuntime content = new ActiveContentRuntime(StatefulContentFixture.items(), ContentRuntimeFixture.plan());

        ToolIdentity identity = ContentToolIdentityResolver.resolve(content, new ItemStack(Material.DIAMOND_PICKAXE));

        assertTrue(identity.nativeItemTags().contains("minecraft:pickaxes"), identity.nativeItemTags().toString());
    }
}
