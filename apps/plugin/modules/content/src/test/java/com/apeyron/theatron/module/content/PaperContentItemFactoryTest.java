package com.apeyron.theatron.module.content;

import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Registry;
import org.bukkit.attribute.Attribute;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.persistence.PersistentDataContainer;
import org.bukkit.persistence.PersistentDataType;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doNothing;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.never;

final class PaperContentItemFactoryTest {
    @Test
    void selectedBaseKeepsVanillaStackPropertiesWithoutGameplayOverrides() throws Exception {
        MockBukkit.mock();
        try {
            for (Material material : new Material[] {
                Material.PAPER, Material.DIAMOND_SWORD, Material.APPLE,
                Material.STONE, Material.BOW, Material.ENDER_PEARL, Material.SHIELD
            }) {
                var fixture = ContentRuntimeFixture.json();
                var body = fixture.getAsJsonObject("body");
                body.getAsJsonObject("carrier").addProperty("material", material.getKey().toString());
                body.add("dataComponents", new com.google.gson.JsonObject());
                for (String field : new String[] {"capabilities", "recipes", "mechanics", "persistentData"}) {
                    body.add(field, new com.google.gson.JsonArray());
                }
                var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");
                // The 1.21.4 MockBukkit cannot set item_model. Isolate only that presentation
                // setter; keep real native item metadata and stack capacity for this regression.
                ItemStack supplied = spy(new ItemStack(material));
                ItemMeta metadata = spy(supplied.getItemMeta());
                doNothing().when(metadata).setItemModel(any());
                doReturn(metadata).when(supplied).getItemMeta();
                var factory = new PaperContentItemFactory(selected -> {
                    assertEquals(material, selected);
                    return supplied;
                });
                ItemStack vanilla = new ItemStack(material);
                ItemStack custom = factory.create(definition, 64);
                assertEquals(material, custom.getType());
                assertEquals(vanilla.getMaxStackSize(), custom.getMaxStackSize());
                assertEquals(vanilla.getMaxStackSize(), custom.getAmount());
                assertEquals("theatron:lightning_sword", factory.itemKey(custom));
                verify(metadata).setItemModel(NamespacedKey.fromString("theatron:item/lightning_sword"));
                assertEquals(vanilla.getItemMeta().isUnbreakable(), custom.getItemMeta().isUnbreakable());
                assertEquals(vanilla.getItemMeta().hasAttributeModifiers(), custom.getItemMeta().hasAttributeModifiers());
                if (vanilla.getItemMeta() instanceof org.bukkit.inventory.meta.Damageable base) {
                    var changed = (org.bukkit.inventory.meta.Damageable) custom.getItemMeta();
                    verify(changed, never()).setMaxDamage(anyInt());
                    assertEquals(base.getDamage(), changed.getDamage());
                }
            }
        } catch (org.mockbukkit.mockbukkit.exception.UnimplementedOperationException error) {
            throw new AssertionError("Base material coverage must not silently skip", error);
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void exactTargetFactoryUsesSignedItemModelAndNamespacedIdentity() throws Exception {
        var fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").getAsJsonObject("presentation").addProperty("name",
            "<color:#FFAA00><bold>Spada dorata</bold></color>");
        ContentPlan.ItemDefinition definition = ContentRuntimeFixture.parse(fixture).items()
            .get("theatron:lightning_sword");
        ItemStack stack = mock(ItemStack.class);
        ItemMeta meta = mock(ItemMeta.class);
        PersistentDataContainer persistentData = mock(PersistentDataContainer.class);
        when(stack.getItemMeta()).thenReturn(meta);
        when(stack.getMaxStackSize()).thenReturn(1);
        when(stack.getType()).thenReturn(Material.PAPER);
        when(stack.hasItemMeta()).thenReturn(true);
        when(meta.getPersistentDataContainer()).thenReturn(persistentData);
        NamespacedKey identityKey = NamespacedKey.fromString("theatron:content_key");
        when(persistentData.get(identityKey, PersistentDataType.STRING)).thenReturn("theatron:lightning_sword");
        PaperContentItemFactory factory = new PaperContentItemFactory(material -> {
            assertEquals(Material.PAPER, material);
            return stack;
        });

        assertEquals(stack, factory.create(definition, 5));
        verify(meta).displayName(net.kyori.adventure.text.Component.text("Spada dorata")
            .color(net.kyori.adventure.text.format.TextColor.color(0xFFAA00))
            .decorate(net.kyori.adventure.text.format.TextDecoration.BOLD));

        assertEquals("theatron:lightning_sword", factory.itemKey(stack));
        verify(meta).setItemModel(NamespacedKey.fromString("theatron:item/lightning_sword"));
        verify(meta).setMaxStackSize(1);
        verify(meta).setUnbreakable(true);
        verify(persistentData).set(identityKey, PersistentDataType.STRING, "theatron:lightning_sword");
        verify(stack).setAmount(1);
    }

    @Test
    void appliesExplicitDamageAndMaximumToTheNativeDamageableStack() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            var body = fixture.getAsJsonObject("body");
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_sword");
            var components = body.getAsJsonObject("dataComponents");
            var maxDamage = new com.google.gson.JsonObject();
            maxDamage.addProperty("type", "integer");
            maxDamage.addProperty("value", 100);
            components.add("minecraft:max_damage", maxDamage);
            var damage = new com.google.gson.JsonObject();
            damage.addProperty("type", "integer");
            damage.addProperty("value", 7);
            components.add("minecraft:damage", damage);
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");

            ItemStack supplied = spy(new ItemStack(Material.DIAMOND_SWORD));
            ItemMeta metadata = spy(supplied.getItemMeta());
            doNothing().when(metadata).setItemModel(any());
            doReturn(metadata).when(supplied).getItemMeta();
            ItemStack result = new PaperContentItemFactory(selected -> supplied).create(definition, 1);

            assertEquals(7, ((org.bukkit.inventory.meta.Damageable) result.getItemMeta()).getDamage());
            assertEquals(100, ((org.bukkit.inventory.meta.Damageable) result.getItemMeta()).getMaxDamage());
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void appliesNativeEnchantmentsEnchantabilityAttributesAndEquippableSlot() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            var body = fixture.getAsJsonObject("body");
            var components = body.getAsJsonObject("dataComponents");
            var enchantable = new com.google.gson.JsonObject();
            enchantable.addProperty("type", "integer");
            enchantable.addProperty("value", 15);
            components.add("minecraft:enchantable", enchantable);
            var enchantments = new com.google.gson.JsonObject();
            enchantments.addProperty("type", "object");
            enchantments.add("value", new com.google.gson.JsonObject());
            enchantments.getAsJsonObject("value").addProperty("minecraft:sharpness", 3);
            components.add("minecraft:enchantments", enchantments);
            var equippable = new com.google.gson.JsonObject();
            equippable.addProperty("type", "object");
            equippable.add("value", new com.google.gson.JsonObject());
            equippable.getAsJsonObject("value").addProperty("slot", "head");
            equippable.getAsJsonObject("value").addProperty("model", "theatron:item/lightning_sword");
            components.add("minecraft:equippable", equippable);
            var attributes = new com.google.gson.JsonObject();
            attributes.addProperty("type", "list");
            attributes.add("value", com.google.gson.JsonParser.parseString(
                "[{\"key\":\"theatron:blade_damage\",\"attribute\":\"minecraft:attack_damage\",\"amount\":2,\"operation\":\"add-value\",\"slot\":\"main-hand\"}]"));
            components.add("minecraft:attribute_modifiers", attributes);
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");

            ItemStack supplied = spy(new ItemStack(Material.DIAMOND_SWORD));
            ItemMeta metadata = spy(supplied.getItemMeta());
            doNothing().when(metadata).setItemModel(any());
            doReturn(metadata).when(supplied).getItemMeta();
            ItemStack result = new PaperContentItemFactory(selected -> supplied).create(definition, 1);
            ItemMeta resultMeta = result.getItemMeta();

            assertEquals(15, resultMeta.getEnchantable());
            assertEquals(3, resultMeta.getEnchants().get(Registry.ENCHANTMENT.get(NamespacedKey.fromString("minecraft:sharpness"))));
            assertEquals(EquipmentSlot.HEAD, resultMeta.getEquippable().getSlot());
            assertEquals(NamespacedKey.fromString("theatron:item/lightning_sword"), resultMeta.getEquippable().getModel());
            Attribute attribute = Registry.ATTRIBUTE.get(NamespacedKey.fromString("minecraft:attack_damage"));
            assertEquals(1, resultMeta.getAttributeModifiers(attribute).size());
            assertEquals(NamespacedKey.fromString("theatron:blade_damage"), resultMeta.getAttributeModifiers(attribute).iterator().next().getKey());
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void appliesNativeConsumptionEffectsRemainderAndCooldown() throws Exception {
        MockBukkit.mock();
        try {
            var bottle = ContentRuntimeFixture.json();
            bottle.addProperty("key", "theatron:bottle");
            bottle.getAsJsonObject("body").getAsJsonObject("presentation")
                .addProperty("name", "Bottiglia");
            bottle.getAsJsonObject("body").add("recipes", new com.google.gson.JsonArray());
            var consumable = ContentRuntimeFixture.json();
            var components = consumable.getAsJsonObject("body").getAsJsonObject("dataComponents");
            components.add("minecraft:food", com.google.gson.JsonParser.parseString(
                "{\"type\":\"object\",\"value\":{\"nutrition\":6,\"saturation\":0.8,\"canAlwaysEat\":true}}"));
            components.add("minecraft:consumable", com.google.gson.JsonParser.parseString("""
                {"type":"object","value":{"consumeSeconds":1.6,"animation":"eat",
                "sound":"minecraft:entity.generic.eat","particles":true,"effects":[
                {"type":"apply-status-effects","probability":1,"effects":[{"effect":"minecraft:speed",
                "durationTicks":200,"amplifier":1,"ambient":false,"particles":true,"icon":true}]},
                {"type":"play-sound","sound":"minecraft:entity.player.burp"}]}}
                """));
            components.add("minecraft:use_remainder", com.google.gson.JsonParser.parseString(
                "{\"type\":\"namespaced-key\",\"value\":\"theatron:bottle\"}"));
            components.add("minecraft:use_cooldown", com.google.gson.JsonParser.parseString(
                "{\"type\":\"object\",\"value\":{\"seconds\":2.5,\"group\":\"theatron:potions\"}}"));
            var plan = ContentRuntimeFixture.parse(java.util.List.of(
                ContentRuntimeFixture.resource(bottle), ContentRuntimeFixture.resource(consumable)));
            var runtime = new ActiveContentRuntime(StatefulContentFixture.paperItems(), plan);

            ItemStack result = runtime.createItem("theatron:lightning_sword", 2);
            var food = result.getItemMeta().getFood();
            var use = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.CONSUMABLE);
            var remainder = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.USE_REMAINDER);
            var cooldown = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.USE_COOLDOWN);

            assertNotNull(food); assertEquals(6, food.getNutrition()); assertEquals(0.8f, food.getSaturation());
            assertNotNull(use); assertEquals(1.6f, use.consumeSeconds()); assertEquals(2, use.consumeEffects().size());
            assertNotNull(remainder); assertEquals("theatron:bottle", runtime.itemKey(remainder.transformInto()));
            assertEquals(1, remainder.transformInto().getAmount(), "Native remainder must be one item");
            assertNotNull(cooldown); assertEquals(2.5f, cooldown.seconds());
            assertEquals(net.kyori.adventure.key.Key.key("theatron:potions"), cooldown.cooldownGroup());
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void materializesNativeToolRulesWithoutChangingContentIdentity() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            var body = fixture.getAsJsonObject("body");
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_pickaxe");
            body.getAsJsonObject("dataComponents").add("minecraft:tool", com.google.gson.JsonParser.parseString("""
                {"type":"object","value":{"defaultMiningSpeed":8.5,"damagePerBlock":1,"rules":[
                {"blocks":["minecraft:stone","minecraft:iron_ore"],"speed":8.5,"correctForDrops":true},
                {"tags":["minecraft:mineable/pickaxe"],"speed":6.0,"correctForDrops":false}]}}
                """));
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");
            ItemStack result = new PaperContentItemFactory().create(definition, 1);

            var tool = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.TOOL);
            assertNotNull(tool);
            assertEquals(8.5f, tool.defaultMiningSpeed());
            assertEquals(1, tool.damagePerBlock());
            assertEquals("theatron:lightning_sword", new PaperContentItemFactory().itemKey(result));
            assertEquals(2, tool.rules().size());
            assertEquals(8.5f, tool.rules().get(0).speed());
            assertEquals(net.kyori.adventure.util.TriState.TRUE, tool.rules().get(0).correctForDrops());
            assertEquals(net.kyori.adventure.util.TriState.FALSE, tool.rules().get(1).correctForDrops());
            assertTrue(tool.rules().get(1).blocks() instanceof io.papermc.paper.registry.tag.Tag,
                "tag-only tool rules must retain native Paper tag authority");
            assertEquals(2, tool.rules().get(0).blocks().resolve(Registry.BLOCK).stream()
                .filter(block -> Set.of("minecraft:stone", "minecraft:iron_ore").contains(Registry.BLOCK.getKey(block).toString()))
                .count());
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void materializesNativeRepairableWithoutChangingContentIdentity() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            var body = fixture.getAsJsonObject("body");
            body.getAsJsonObject("carrier").addProperty("material", "minecraft:diamond_pickaxe");
            body.getAsJsonObject("dataComponents").add("minecraft:repairable", com.google.gson.JsonParser.parseString("""
                {"type":"object","value":{"materials":["minecraft:diamond"]}}
                """));
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");
            ItemStack result = new PaperContentItemFactory().create(definition, 1);

            var repairable = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.REPAIRABLE);
            assertNotNull(repairable);
            assertEquals("theatron:lightning_sword", new PaperContentItemFactory().itemKey(result));
            assertEquals(1, repairable.types().resolve(Registry.ITEM).stream()
                .filter(item -> "minecraft:diamond".equals(Registry.ITEM.getKey(item).toString()))
                .count());
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void materializesNativeJukeboxPlayableWithoutChangingContentIdentity() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            var body = fixture.getAsJsonObject("body");
            body.getAsJsonObject("dataComponents").add("minecraft:jukebox_playable",
                com.google.gson.JsonParser.parseString("""
                {"type":"namespaced-key","value":"minecraft:13"}
                """));
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");
            ItemStack result = new PaperContentItemFactory().create(definition, 1);

            var jukebox = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.JUKEBOX_PLAYABLE);
            assertNotNull(jukebox);
            assertEquals("minecraft:13", jukebox.jukeboxSong().getKey().toString());
            assertEquals("theatron:lightning_sword", new PaperContentItemFactory().itemKey(result));
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void materializesNativeDamageResistantWithoutChangingContentIdentity() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            var body = fixture.getAsJsonObject("body");
            body.getAsJsonObject("dataComponents").add("minecraft:damage_resistant",
                com.google.gson.JsonParser.parseString("""
                {"type":"namespaced-key","value":"minecraft:is_fire"}
                """));
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");
            ItemStack result = new PaperContentItemFactory().create(definition, 1);

            var resistant = result.getData(io.papermc.paper.datacomponent.DataComponentTypes.DAMAGE_RESISTANT);
            assertNotNull(resistant);
            assertEquals("theatron:lightning_sword", new PaperContentItemFactory().itemKey(result));
            // Paper 1.21.4 exposes types() as the bare TagKey; Paper 26.2 exposes it as a resolved
            // Tag (a RegistryKeySet) — unrelated interfaces at compile time, so this test erases to
            // Object first. Both retain native tag identity, just at different API shapes.
            Object types = resistant.types();
            var tagKey = types instanceof io.papermc.paper.registry.tag.TagKey<?> direct
                ? direct : ((io.papermc.paper.registry.tag.Tag<?>) types).tagKey();
            assertEquals("minecraft:is_fire", tagKey.key().asString());
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void allocatesFreshGrantTimeInstanceIdentityIgnoringTheAuthoredPlaceholder() throws Exception {
        MockBukkit.mock();
        try {
            // The fixture item authors a placeholder theatron:item_instance value; it exists only
            // to mark the item stateful and must never be the value two separate grants carry.
            var definition = ContentRuntimeFixture.plan().items().get("theatron:lightning_sword");
            var authoredPlaceholder = definition.persistentData().stream()
                .filter(value -> "theatron:item_instance".equals(value.key()))
                .findFirst().orElseThrow().value().getAsString();

            ItemStack first = new PaperContentItemFactory().create(definition, 1);
            ItemStack second = new PaperContentItemFactory().create(definition, 1);
            NamespacedKey instanceKey = NamespacedKey.fromString("theatron:item_instance");
            String firstInstance = first.getItemMeta().getPersistentDataContainer().get(instanceKey, PersistentDataType.STRING);
            String secondInstance = second.getItemMeta().getPersistentDataContainer().get(instanceKey, PersistentDataType.STRING);

            assertNotNull(firstInstance);
            assertNotNull(secondInstance);
            assertNotEquals(authoredPlaceholder, firstInstance, "grant must not reuse the authored placeholder");
            assertNotEquals(firstInstance, secondInstance, "two independent grants must not share one identity");
            assertDoesNotThrow(() -> java.util.UUID.fromString(firstInstance));
            assertDoesNotThrow(() -> java.util.UUID.fromString(secondInstance));
            assertFalse(first.isSimilar(second),
                "two grants of the same stateful item must never natively stack/merge, since each carries a distinct identity");
        } finally {
            MockBukkit.unmock();
        }
    }

    @Test
    void grantsChargesFullAtTheAuthoredMaximumAndOmitsTheFieldWithoutTheCapability() throws Exception {
        MockBukkit.mock();
        try {
            var fixture = ContentRuntimeFixture.json();
            fixture.getAsJsonObject("body").getAsJsonArray("capabilities").add(
                com.google.gson.JsonParser.parseString("""
                {"id":"theatron:charges","version":1,"config":{"maximum":5}}
                """));
            var definition = ContentRuntimeFixture.parse(fixture).items().get("theatron:lightning_sword");
            ItemStack result = new PaperContentItemFactory().create(definition, 1);

            NamespacedKey chargeKey = NamespacedKey.fromString("theatron:item_charges");
            Integer charges = result.getItemMeta().getPersistentDataContainer()
                .get(chargeKey, org.bukkit.persistence.PersistentDataType.INTEGER);
            assertEquals(5, charges, "a charge-capable item grants full at its authored maximum");

            ItemStack plain = new PaperContentItemFactory().create(
                ContentRuntimeFixture.plan().items().get("theatron:lightning_sword"), 1);
            assertNull(plain.getItemMeta().getPersistentDataContainer().get(chargeKey, org.bukkit.persistence.PersistentDataType.INTEGER),
                "an item without the charges capability carries no charge field at all");
        } finally {
            MockBukkit.unmock();
        }
    }
}
