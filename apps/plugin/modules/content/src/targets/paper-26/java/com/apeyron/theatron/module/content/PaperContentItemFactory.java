package com.apeyron.theatron.module.content;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.minimessage.MiniMessage;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.Registry;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeModifier;
import org.bukkit.enchantments.Enchantment;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.EquipmentSlotGroup;
import org.bukkit.inventory.ItemRarity;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.meta.Damageable;
import org.bukkit.inventory.meta.ItemMeta;
import org.bukkit.persistence.PersistentDataContainer;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.potion.PotionEffect;

import java.util.ArrayList;
import java.util.Locale;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;

/** Item factory of the paper-26 source family, selected by the target build (ADR-0134). */
final class PaperContentItemFactory implements ContentItemFactory {
    private static final MiniMessage MINI_MESSAGE = MiniMessage.miniMessage();
    private static final NamespacedKey CONTENT_KEY = Objects.requireNonNull(
        NamespacedKey.fromString("theatron:content_key"));
    private static final NamespacedKey CHARGE_KEY = Objects.requireNonNull(
        NamespacedKey.fromString("theatron:item_charges"));
    private final Function<Material, ItemStack> stacks;

    PaperContentItemFactory() {
        this(ItemStack::new);
    }

    PaperContentItemFactory(Function<Material, ItemStack> stacks) {
        this.stacks = Objects.requireNonNull(stacks, "item stack factory");
    }

    @Override
    public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
        return create(null, definition, amount);
    }

    @Override
    public ItemStack create(ContentPlan plan, ContentPlan.ItemDefinition definition, int amount) {
        Material carrier = Material.matchMaterial(definition.carrierMaterial());
        if (carrier == null || carrier.isAir()) throw new IllegalArgumentException("invalid carrier material");
        ItemStack stack = stacks.apply(carrier);
        ItemMeta meta = stack.getItemMeta();
        meta.displayName(MINI_MESSAGE.deserialize(definition.presentation().name()));
        meta.lore(definition.presentation().lore().stream().map(MINI_MESSAGE::deserialize).map(Component.class::cast).toList());
        meta.setItemModel(requireKey(definition.presentation().key()));
        for (ContentPlan.ItemComponent component : definition.components())
            if (!stackComponent(component)) apply(meta, component);
        for (ContentPlan.PersistentValue value : definition.persistentData()) apply(meta.getPersistentDataContainer(), value);
        meta.getPersistentDataContainer().set(CONTENT_KEY, PersistentDataType.STRING, definition.key());
        // theatron:item_charges is plugin-managed: grant-time charges always start full, never
        // an author-declared field, so there is nothing here to preserve/merge from persistentData.
        definition.capability(ContentPlan.ChargeCapability.class).ifPresent(charges ->
            meta.getPersistentDataContainer().set(CHARGE_KEY, PersistentDataType.INTEGER, charges.maximum()));
        stack.setItemMeta(meta);
        for (ContentPlan.ItemComponent component : definition.components())
            if (stackComponent(component)) apply(stack, plan, component);
        for (ContentPlan.ItemComponent component : definition.components())
            if (component instanceof ContentPlan.IntegerComponent value
                && ("minecraft:max_damage".equals(value.key()) || "minecraft:damage".equals(value.key()))
                && !(meta instanceof Damageable)) apply(stack, plan, component);
        stack.setAmount(Math.max(1, Math.min(amount, stack.getMaxStackSize())));
        return stack;
    }

    private static boolean stackComponent(ContentPlan.ItemComponent component) {
        return component instanceof ContentPlan.ConsumableComponent
            || component instanceof ContentPlan.UseRemainderComponent
            || component instanceof ContentPlan.UseCooldownComponent
            || component instanceof ContentPlan.ToolComponent
            || component instanceof ContentPlan.RepairableComponent
            || (component instanceof ContentPlan.KeyComponent value && isStackKeyComponent(value.key()));
    }

    private static boolean isStackKeyComponent(String key) {
        return "minecraft:jukebox_playable".equals(key) || "minecraft:damage_resistant".equals(key);
    }

    private void apply(ItemStack stack, ContentPlan plan, ContentPlan.ItemComponent component) {
        if (component instanceof ContentPlan.IntegerComponent value) {
            if (stack.getItemMeta() instanceof Damageable) return;
            switch (value.key()) {
                case "minecraft:max_damage" -> stack.setData(
                    io.papermc.paper.datacomponent.DataComponentTypes.MAX_DAMAGE, value.value());
                case "minecraft:damage" -> stack.setData(
                    io.papermc.paper.datacomponent.DataComponentTypes.DAMAGE, value.value());
                default -> throw new IllegalArgumentException("unsupported stack integer component: " + value.key());
            }
            return;
        }
        if (component instanceof ContentPlan.ConsumableComponent value) {
            var builder = io.papermc.paper.datacomponent.item.Consumable.consumable()
                .consumeSeconds((float) value.consumeSeconds())
                .animation(io.papermc.paper.datacomponent.item.consumable.ItemUseAnimation.valueOf(value.animation().name()))
                .sound(net.kyori.adventure.key.Key.key(value.sound()))
                .hasConsumeParticles(value.particles());
            for (ContentPlan.ConsumeEffect effect : value.effects()) builder.addEffect(consumeEffect(effect));
            stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.CONSUMABLE, builder);
            return;
        }
        if (component instanceof ContentPlan.UseRemainderComponent value) {
            if (plan == null) throw new IllegalArgumentException("use remainder requires active content plan");
            ContentPlan.ItemDefinition remainder = plan.items().get(value.itemKey());
            if (remainder == null) throw new IllegalArgumentException("unknown remainder item: " + value.itemKey());
            stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.USE_REMAINDER,
                io.papermc.paper.datacomponent.item.UseRemainder.useRemainder(create(plan, remainder, 1)));
            return;
        }
        if (component instanceof ContentPlan.UseCooldownComponent value) {
            var builder = io.papermc.paper.datacomponent.item.UseCooldown.useCooldown((float) value.seconds());
            value.group().ifPresent(group -> builder.cooldownGroup(net.kyori.adventure.key.Key.key(group)));
            stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.USE_COOLDOWN, builder);
            return;
        }
        if (component instanceof ContentPlan.ToolComponent value) {
            var builder = io.papermc.paper.datacomponent.item.Tool.tool()
                .defaultMiningSpeed((float) value.defaultMiningSpeed())
                .damagePerBlock(value.damagePerBlock());
            for (ContentPlan.ToolRule rule : value.rules()) {
                var correctForDrops = rule.correctForDrops()
                    .map(correct -> correct
                        ? net.kyori.adventure.util.TriState.TRUE
                        : net.kyori.adventure.util.TriState.FALSE)
                    .orElse(net.kyori.adventure.util.TriState.NOT_SET);
                var speed = rule.speed().map(Double::floatValue).orElse(null);
                for (var blocks : blockSets(rule)) {
                    builder.addRule(io.papermc.paper.datacomponent.item.Tool.rule(
                        blocks, speed, correctForDrops));
                }
            }
            stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.TOOL, builder);
            return;
        }
        if (component instanceof ContentPlan.RepairableComponent value) {
            var items = new LinkedHashMap<String, io.papermc.paper.registry.TypedKey<org.bukkit.inventory.ItemType>>();
            for (String material : value.materials()) {
                items.put(material, io.papermc.paper.registry.RegistryKey.ITEM.typedKey(requireKey(material)));
            }
            stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.REPAIRABLE,
                io.papermc.paper.datacomponent.item.Repairable.repairable(io.papermc.paper.registry.set.RegistrySet.keySet(
                    io.papermc.paper.registry.RegistryKey.ITEM, items.values())));
            return;
        }
        if (component instanceof ContentPlan.KeyComponent value && isStackKeyComponent(value.key())) {
            if ("minecraft:jukebox_playable".equals(value.key())) {
                var song = Registry.JUKEBOX_SONG.get(requireKey(value.value()));
                if (song == null) throw new IllegalArgumentException("unknown jukebox song: " + value.value());
                stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.JUKEBOX_PLAYABLE,
                    io.papermc.paper.datacomponent.item.JukeboxPlayable.jukeboxPlayable(song));
            } else {
                var tagKey = io.papermc.paper.registry.RegistryKey.DAMAGE_TYPE.tagKey(requireKey(value.value()));
                var tag = Registry.DAMAGE_TYPE.getTag(tagKey);
                if (tag == null) throw new IllegalArgumentException("unknown damage type tag: " + value.value());
                stack.setData(io.papermc.paper.datacomponent.DataComponentTypes.DAMAGE_RESISTANT,
                    io.papermc.paper.datacomponent.item.DamageResistant.damageResistant(tag));
            }
            return;
        }
        throw new IllegalArgumentException("unsupported stack component: " + component.getClass().getName());
    }

    private static List<io.papermc.paper.registry.set.RegistryKeySet<org.bukkit.block.BlockType>> blockSets(
        ContentPlan.ToolRule rule
    ) {
        var sets = new ArrayList<io.papermc.paper.registry.set.RegistryKeySet<org.bukkit.block.BlockType>>();
        if (!rule.blocks().isEmpty()) {
            var keys = new LinkedHashMap<String, io.papermc.paper.registry.TypedKey<org.bukkit.block.BlockType>>();
            for (String block : rule.blocks()) {
                keys.put(block, io.papermc.paper.registry.RegistryKey.BLOCK.typedKey(requireKey(block)));
            }
            sets.add(io.papermc.paper.registry.set.RegistrySet.keySet(
                io.papermc.paper.registry.RegistryKey.BLOCK, keys.values()));
        }
        for (String tagKey : rule.tags()) {
            var tag = Registry.BLOCK.getTag(io.papermc.paper.registry.RegistryKey.BLOCK.tagKey(tagKey));
            if (tag == null) throw new IllegalArgumentException("unknown block tag: " + tagKey);
            sets.add(tag);
        }
        return List.copyOf(sets);
    }

    private static io.papermc.paper.datacomponent.item.consumable.ConsumeEffect consumeEffect(ContentPlan.ConsumeEffect effect) {
        if (effect instanceof ContentPlan.ApplyStatusEffects value) {
            var effects = value.effects().stream().map(PaperContentItemFactory::potionEffect).toList();
            return io.papermc.paper.datacomponent.item.consumable.ConsumeEffect.applyStatusEffects(
                effects, (float) value.probability());
        }
        if (effect instanceof ContentPlan.RemoveStatusEffects value) {
            var effects = value.effects().stream().map(key -> Registry.MOB_EFFECT.get(requireKey(key))).toList();
            return io.papermc.paper.datacomponent.item.consumable.ConsumeEffect.removeEffects(
                io.papermc.paper.registry.set.RegistrySet.keySetFromValues(
                    io.papermc.paper.registry.RegistryKey.MOB_EFFECT, effects));
        }
        if (effect instanceof ContentPlan.ClearAllStatusEffects)
            return io.papermc.paper.datacomponent.item.consumable.ConsumeEffect.clearAllStatusEffects();
        if (effect instanceof ContentPlan.TeleportRandomly value)
            return io.papermc.paper.datacomponent.item.consumable.ConsumeEffect.teleportRandomlyEffect((float) value.diameter());
        if (effect instanceof ContentPlan.PlaySound value)
            return io.papermc.paper.datacomponent.item.consumable.ConsumeEffect.playSoundConsumeEffect(
                net.kyori.adventure.key.Key.key(value.sound()));
        throw new IllegalArgumentException("unsupported consumption effect: " + effect.getClass().getName());
    }

    private static PotionEffect potionEffect(ContentPlan.StatusEffect value) {
        var type = Registry.MOB_EFFECT.get(requireKey(value.effect()));
        if (type == null) throw new IllegalArgumentException("unknown mob effect: " + value.effect());
        return new PotionEffect(type, value.durationTicks(), value.amplifier(), value.ambient(), value.particles(), value.icon());
    }

    @Override
    public String itemKey(ItemStack stack) {
        if (stack == null || stack.getType().isAir() || !stack.hasItemMeta()) return null;
        return stack.getItemMeta().getPersistentDataContainer().get(CONTENT_KEY, PersistentDataType.STRING);
    }

    private static void apply(ItemMeta meta, ContentPlan.ItemComponent component) {
        if (component instanceof ContentPlan.IntegerComponent value) {
            switch (value.key()) {
                case "minecraft:max_stack_size" -> meta.setMaxStackSize(value.value());
                case "minecraft:max_damage" -> {
                    if (meta instanceof Damageable damageable) damageable.setMaxDamage(value.value());
                }
                case "minecraft:damage" -> {
                    if (meta instanceof Damageable damageable) damageable.setDamage(value.value());
                }
                case "minecraft:enchantable" -> meta.setEnchantable(value.value());
                default -> throw new IllegalArgumentException("unsupported integer component: " + value.key());
            }
            return;
        }
        if (component instanceof ContentPlan.FlagComponent value) {
            if ("minecraft:unbreakable".equals(value.key())) meta.setUnbreakable(true);
            else throw new IllegalArgumentException("unsupported flag component: " + value.key());
            return;
        }
        if (component instanceof ContentPlan.BooleanComponent value) {
            if ("minecraft:enchantment_glint_override".equals(value.key())) {
                meta.setEnchantmentGlintOverride(value.value());
            } else throw new IllegalArgumentException("unsupported boolean component: " + value.key());
            return;
        }
        if (component instanceof ContentPlan.RichTextComponent value) {
            meta.lore(value.lines().stream().map(MINI_MESSAGE::deserialize).map(Component.class::cast).toList());
            return;
        }
        if (component instanceof ContentPlan.KeyComponent value) {
            String rarity = value.value().substring(value.value().indexOf(':') + 1).toUpperCase(Locale.ROOT);
            meta.setRarity(ItemRarity.valueOf(rarity));
            return;
        }
        if (component instanceof ContentPlan.FoodComponent value) {
            var food = meta.getFood();
            food.setNutrition(value.nutrition());
            food.setSaturation((float) value.saturation());
            food.setCanAlwaysEat(value.canAlwaysEat());
            meta.setFood(food);
            return;
        }
        if (component instanceof ContentPlan.EquippableComponent value) {
            var equippable = meta.getEquippable();
            equippable.setSlot(equipmentSlot(value.slot()));
            value.model().ifPresent(model -> equippable.setModel(requireKey(model)));
            meta.setEquippable(equippable);
            return;
        }
        if (component instanceof ContentPlan.AttributeModifiersComponent value) {
            for (ContentPlan.AttributeModifier modifier : value.modifiers()) apply(meta, modifier);
            return;
        }
        if (component instanceof ContentPlan.EnchantmentsComponent value) {
            for (var entry : value.enchantments().entrySet()) {
                Enchantment enchantment = Registry.ENCHANTMENT.get(requireKey(entry.getKey()));
                if (enchantment == null) throw new IllegalArgumentException("unknown enchantment: " + entry.getKey());
                meta.addEnchant(enchantment, entry.getValue(), true);
            }
            return;
        }
        throw new IllegalArgumentException("unsupported item component: " + component.getClass().getName());
    }

    private static void apply(ItemMeta meta, ContentPlan.AttributeModifier modifier) {
        Attribute attribute = Registry.ATTRIBUTE.get(requireKey(modifier.attribute()));
        if (attribute == null) throw new IllegalArgumentException("unknown attribute: " + modifier.attribute());
        AttributeModifier.Operation operation = switch (modifier.operation()) {
            case ADD_VALUE -> AttributeModifier.Operation.ADD_NUMBER;
            case ADD_MULTIPLIED_BASE -> AttributeModifier.Operation.ADD_SCALAR;
            case ADD_MULTIPLIED_TOTAL -> AttributeModifier.Operation.MULTIPLY_SCALAR_1;
        };
        meta.addAttributeModifier(attribute, new AttributeModifier(
            requireKey(modifier.key()), modifier.amount(), operation, equipmentGroup(modifier.slot())));
    }

    private static void apply(PersistentDataContainer target, ContentPlan.PersistentValue value) {
        NamespacedKey key = requireKey(value.key());
        switch (value.type()) {
            case BYTE -> target.set(key, PersistentDataType.BYTE, value.value().getAsByte());
            case SHORT -> target.set(key, PersistentDataType.SHORT, value.value().getAsShort());
            case INTEGER -> target.set(key, PersistentDataType.INTEGER, value.value().getAsInt());
            case LONG -> target.set(key, PersistentDataType.LONG, value.value().getAsLong());
            case FLOAT -> target.set(key, PersistentDataType.FLOAT, value.value().getAsFloat());
            case DOUBLE -> target.set(key, PersistentDataType.DOUBLE, value.value().getAsDouble());
            case STRING -> target.set(key, PersistentDataType.STRING, value.value().getAsString());
            // theatron:item_instance is plugin-reserved identity: every grant allocates a fresh
            // instance regardless of the authored placeholder value, so no two granted stacks
            // ever start out sharing one identity.
            case UUID -> target.set(key, PersistentDataType.STRING, "theatron:item_instance".equals(value.key())
                ? java.util.UUID.randomUUID().toString() : value.value().getAsString());
            case BYTE_ARRAY -> target.set(key, PersistentDataType.BYTE_ARRAY, bytes(value.value()));
            case INTEGER_ARRAY -> target.set(key, PersistentDataType.INTEGER_ARRAY, integers(value.value()));
            case LONG_ARRAY -> target.set(key, PersistentDataType.LONG_ARRAY, longs(value.value()));
        }
    }

    private static byte[] bytes(com.google.gson.JsonElement value) {
        byte[] result = new byte[value.getAsJsonArray().size()];
        for (int index = 0; index < result.length; index++) result[index] = value.getAsJsonArray().get(index).getAsByte();
        return result;
    }

    private static int[] integers(com.google.gson.JsonElement value) {
        int[] result = new int[value.getAsJsonArray().size()];
        for (int index = 0; index < result.length; index++) result[index] = value.getAsJsonArray().get(index).getAsInt();
        return result;
    }

    private static long[] longs(com.google.gson.JsonElement value) {
        long[] result = new long[value.getAsJsonArray().size()];
        for (int index = 0; index < result.length; index++) result[index] = value.getAsJsonArray().get(index).getAsLong();
        return result;
    }

    private static EquipmentSlot equipmentSlot(ContentPlan.EquipmentSlot slot) {
        return switch (slot) {
            case MAIN_HAND -> EquipmentSlot.HAND;
            case OFF_HAND -> EquipmentSlot.OFF_HAND;
            case HEAD -> EquipmentSlot.HEAD;
            case CHEST -> EquipmentSlot.CHEST;
            case LEGS -> EquipmentSlot.LEGS;
            case FEET -> EquipmentSlot.FEET;
            case BODY -> EquipmentSlot.BODY;
            case ANY -> throw new IllegalArgumentException("equippable slot cannot be any");
        };
    }

    private static EquipmentSlotGroup equipmentGroup(ContentPlan.EquipmentSlot slot) {
        return switch (slot) {
            case MAIN_HAND -> EquipmentSlotGroup.MAINHAND;
            case OFF_HAND -> EquipmentSlotGroup.OFFHAND;
            case HEAD -> EquipmentSlotGroup.HEAD;
            case CHEST -> EquipmentSlotGroup.CHEST;
            case LEGS -> EquipmentSlotGroup.LEGS;
            case FEET -> EquipmentSlotGroup.FEET;
            case BODY -> EquipmentSlotGroup.BODY;
            case ANY -> EquipmentSlotGroup.ANY;
        };
    }

    private static NamespacedKey requireKey(String value) {
        NamespacedKey key = NamespacedKey.fromString(value);
        if (key == null) throw new IllegalArgumentException("invalid namespaced key: " + value);
        return key;
    }
}
