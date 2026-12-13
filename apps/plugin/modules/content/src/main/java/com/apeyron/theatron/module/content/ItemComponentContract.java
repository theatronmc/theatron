package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.papermc.paper.registry.RegistryKey;
import org.bukkit.NamespacedKey;
import org.bukkit.Registry;
import org.bukkit.enchantments.Enchantment;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

final class ItemComponentContract {
    private ItemComponentContract() {}

    private static final Set<String> COMPONENT_TYPES = Set.of(
        "flag", "boolean", "integer", "decimal", "text", "rich-text", "namespaced-key",
        "color", "list", "object");
    private static final Map<String, String> DATA_COMPONENT_TYPES = Map.ofEntries(
        Map.entry("minecraft:max_stack_size", "integer"),
        Map.entry("minecraft:max_damage", "integer"),
        Map.entry("minecraft:damage", "integer"),
        Map.entry("minecraft:unbreakable", "flag"),
        Map.entry("minecraft:lore", "rich-text"),
        Map.entry("minecraft:rarity", "namespaced-key"),
        Map.entry("minecraft:enchantment_glint_override", "boolean"),
        Map.entry("minecraft:food", "object"),
        Map.entry("minecraft:consumable", "object"),
        Map.entry("minecraft:use_remainder", "namespaced-key"),
        Map.entry("minecraft:use_cooldown", "object"),
        Map.entry("minecraft:equippable", "object"),
        Map.entry("minecraft:tool", "object"),
        Map.entry("minecraft:attribute_modifiers", "list"),
        Map.entry("minecraft:enchantments", "object"),
        Map.entry("minecraft:enchantable", "integer"),
        Map.entry("minecraft:repairable", "object"),
        Map.entry("minecraft:jukebox_playable", "namespaced-key"),
        Map.entry("minecraft:damage_resistant", "namespaced-key"));
    static void validate(
        RuntimeMaterializationContext context,
        String presentationInputHash,
        RuntimeResourceView resource,
        JsonObject components,
        Set<String> itemKeys
    )
        throws InvalidRuntimeResourceException {
        if (components.size() > 128) throw invalid(resource, "body.dataComponents", "component limit exceeded");
        for (Map.Entry<String, JsonElement> entry : components.entrySet()) {
            String path = "body.dataComponents." + entry.getKey();
            namespaced(resource, path, entry.getKey());
            if (Set.of("minecraft:custom_model_data", "minecraft:item_model").contains(entry.getKey())) {
                throw invalid(resource, path, "presentation data is compiler-owned");
            }
            String expectedType = DATA_COMPONENT_TYPES.get(entry.getKey());
            if (expectedType == null) {
                throw invalid(resource, path, "data component is not supported by runtime v1");
            }
            if (!entry.getValue().isJsonObject()) throw invalid(resource, path, "component must be an object");
            JsonObject component = entry.getValue().getAsJsonObject();
            rejectUnknown(resource, component, path, Set.of("type", "value"));
            String type = string(resource, component, "type", path + ".type", 32);
            if (!COMPONENT_TYPES.contains(type)) throw invalid(resource, path + ".type", "component type is not supported: " + type);
            if (!expectedType.equals(type)) {
                throw invalid(resource, path + ".type", "expected component type " + expectedType);
            }
            JsonElement value = component.get("value");
            if ("flag".equals(type)) {
                if (value != null) throw invalid(resource, path + ".value", "flag components have no value");
                continue;
            }
            if (value == null || value.isJsonNull()) throw invalid(resource, path + ".value", "component value is required");
            validateComponentValue(resource, path + ".value", type, value);
            validateKnownComponent(
                context, presentationInputHash, resource, entry.getKey(), path + ".value", value, itemKeys);
        }
    }

    private static void validateKnownComponent(
        RuntimeMaterializationContext context,
        String presentationInputHash,
        RuntimeResourceView resource,
        String componentKey,
        String path,
        JsonElement value,
        Set<String> itemKeys
    ) throws InvalidRuntimeResourceException {
        switch (componentKey) {
            case "minecraft:max_stack_size" -> integer(resource, value, path, 1, 99);
            case "minecraft:max_damage" -> integer(resource, value, path, 1, Integer.MAX_VALUE);
            case "minecraft:damage" -> integer(resource, value, path, 0, Integer.MAX_VALUE);
            case "minecraft:enchantable" -> integer(resource, value, path, 0, 255);
            case "minecraft:enchantments" -> validateEnchantments(resource, value.getAsJsonObject(), path);
            case "minecraft:rarity" -> oneOf(resource, value.getAsString(), path,
                Set.of("minecraft:common", "minecraft:uncommon", "minecraft:rare", "minecraft:epic"));
            case "minecraft:food" -> validateFood(resource, value.getAsJsonObject(), path);
            case "minecraft:consumable" -> validateConsumable(resource, value.getAsJsonObject(), path);
            case "minecraft:use_remainder" -> {
                String itemKey = value.getAsString();
                if (!itemKeys.contains(itemKey)) throw invalid(resource, path, "remainder item is absent from this deployment");
            }
            case "minecraft:use_cooldown" -> validateUseCooldown(resource, value.getAsJsonObject(), path);
            case "minecraft:equippable" -> validateEquippable(
                context, presentationInputHash, resource, value.getAsJsonObject(), path);
            case "minecraft:tool" -> validateTool(resource, value.getAsJsonObject(), path);
            case "minecraft:repairable" -> validateRepairable(resource, value.getAsJsonObject(), path);
            case "minecraft:jukebox_playable" -> {
                String song = namespaced(resource, path, value.getAsString());
                if (Registry.JUKEBOX_SONG.get(NamespacedKey.fromString(song)) == null) {
                    throw invalid(resource, path, "jukebox song is not registered on exact target");
                }
            }
            case "minecraft:damage_resistant" -> {
                String tag = namespaced(resource, path, value.getAsString());
                if (!Registry.DAMAGE_TYPE.hasTag(RegistryKey.DAMAGE_TYPE.tagKey(tag))) {
                    throw invalid(resource, path, "damage type tag is not registered on exact target");
                }
            }
            case "minecraft:attribute_modifiers" -> validateAttributeModifiers(resource, value.getAsJsonArray(), path);
            default -> {
                // Generic type validation above completely defines the remaining scalar components.
            }
        }
    }

    private static void validateFood(RuntimeResourceView resource, JsonObject value, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, value, path, Set.of("nutrition", "saturation", "canAlwaysEat"));
        integer(resource, value, "nutrition", path + ".nutrition", 0, 20);
        decimal(resource, value, "saturation", path + ".saturation", 0, 20);
        if (value.has("canAlwaysEat")) bool(resource, value, "canAlwaysEat", path + ".canAlwaysEat");
    }

    private static void validateUseCooldown(RuntimeResourceView resource, JsonObject value, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, value, path, Set.of("seconds", "group"));
        decimal(resource, value, "seconds", path + ".seconds", 0, 3_600);
        if (value.has("group")) namespaced(resource, path + ".group",
            string(resource, value, "group", path + ".group", 128));
    }

    private static void validateConsumable(RuntimeResourceView resource, JsonObject value, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, value, path, Set.of("consumeSeconds", "animation", "sound", "particles", "effects"));
        decimal(resource, value, "consumeSeconds", path + ".consumeSeconds", 0, 3_600);
        oneOf(resource, string(resource, value, "animation", path + ".animation", 32), path + ".animation",
            Set.of("none", "eat", "drink", "block", "bow", "spear", "crossbow", "spyglass", "toot-horn", "brush", "bundle"));
        registered(resource, value, "sound", path + ".sound", Registry.SOUND_EVENT, "sound event");
        bool(resource, value, "particles", path + ".particles");
        JsonArray effects = array(resource, value, "effects", path + ".effects");
        if (effects.size() > 16) throw invalid(resource, path + ".effects", "consumption effect limit exceeded");
        for (int index = 0; index < effects.size(); index++) validateConsumeEffect(resource,
            object(resource, effects.get(index), path + ".effects[" + index + "]"), path + ".effects[" + index + "]");
    }

    private static void validateConsumeEffect(RuntimeResourceView resource, JsonObject value, String path)
        throws InvalidRuntimeResourceException {
        String type = string(resource, value, "type", path + ".type", 32);
        switch (type) {
            case "apply-status-effects" -> {
                rejectUnknown(resource, value, path, Set.of("type", "probability", "effects"));
                decimal(resource, value, "probability", path + ".probability", 0, 1);
                JsonArray effects = array(resource, value, "effects", path + ".effects");
                if (effects.isEmpty() || effects.size() > 16) throw invalid(resource, path + ".effects", "status effect count is outside 1..16");
                for (int index = 0; index < effects.size(); index++) {
                    String effectPath = path + ".effects[" + index + "]";
                    JsonObject effect = object(resource, effects.get(index), effectPath);
                    rejectUnknown(resource, effect, effectPath, Set.of("effect", "durationTicks", "amplifier", "ambient", "particles", "icon"));
                    registered(resource, effect, "effect", effectPath + ".effect", Registry.MOB_EFFECT, "mob effect");
                    integer(resource, effect, "durationTicks", effectPath + ".durationTicks", 1, 1_000_000);
                    integer(resource, effect, "amplifier", effectPath + ".amplifier", 0, 255);
                    bool(resource, effect, "ambient", effectPath + ".ambient");
                    bool(resource, effect, "particles", effectPath + ".particles");
                    bool(resource, effect, "icon", effectPath + ".icon");
                }
            }
            case "remove-status-effects" -> {
                rejectUnknown(resource, value, path, Set.of("type", "effects"));
                JsonArray effects = array(resource, value, "effects", path + ".effects");
                if (effects.isEmpty() || effects.size() > 16) throw invalid(resource, path + ".effects", "status effect count is outside 1..16");
                for (int index = 0; index < effects.size(); index++) {
                    String effectPath = path + ".effects[" + index + "]";
                    JsonElement raw = effects.get(index);
                    if (!raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isString()
                        || raw.getAsString().length() > 128)
                        throw invalid(resource, effectPath, "string is required");
                    String key = namespaced(resource, effectPath, raw.getAsString());
                    if (Registry.MOB_EFFECT.get(NamespacedKey.fromString(key)) == null)
                        throw invalid(resource, effectPath, "mob effect is not registered on exact target");
                }
            }
            case "clear-all-status-effects" -> rejectUnknown(resource, value, path, Set.of("type"));
            case "teleport-randomly" -> {
                rejectUnknown(resource, value, path, Set.of("type", "diameter"));
                decimal(resource, value, "diameter", path + ".diameter", 0, 256);
            }
            case "play-sound" -> {
                rejectUnknown(resource, value, path, Set.of("type", "sound"));
                registered(resource, value, "sound", path + ".sound", Registry.SOUND_EVENT, "sound event");
            }
            default -> throw invalid(resource, path + ".type", "consumption effect type is unsupported");
        }
    }

    private static <T extends org.bukkit.Keyed> void registered(RuntimeResourceView resource, JsonObject value,
        String field, String path, Registry<T> registry, String label) throws InvalidRuntimeResourceException {
        String key = namespaced(resource, path, string(resource, value, field, path, 128));
        if (registry.get(NamespacedKey.fromString(key)) == null)
            throw invalid(resource, path, label + " is not registered on exact target");
    }

    private static void validateEquippable(
        RuntimeMaterializationContext context,
        String presentationInputHash,
        RuntimeResourceView resource,
        JsonObject value,
        String path
    )
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, value, path, Set.of("slot", "model"));
        oneOf(resource, string(resource, value, "slot", path + ".slot", 32), path + ".slot",
            Set.of("main-hand", "off-hand", "head", "chest", "legs", "feet", "body"));
        if (value.has("model")) {
            String model = namespaced(
                resource, path + ".model", string(resource, value, "model", path + ".model", 128));
            context.requirePresentation(resource.key(), presentationInputHash, model);
        }
    }

    private static void validateTool(RuntimeResourceView resource, JsonObject value, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, value, path, Set.of("defaultMiningSpeed", "damagePerBlock", "rules"));
        decimal(resource, value, "defaultMiningSpeed", path + ".defaultMiningSpeed", 0, 1_024);
        integer(resource, value, "damagePerBlock", path + ".damagePerBlock", 0, 64);
        JsonArray rules = array(resource, value, "rules", path + ".rules");
        if (rules.size() > 64) throw invalid(resource, path + ".rules", "tool rule limit exceeded");
        for (int index = 0; index < rules.size(); index++) {
            String rulePath = path + ".rules[" + index + "]";
            JsonObject rule = object(resource, rules.get(index), rulePath);
            rejectUnknown(resource, rule, rulePath, Set.of("blocks", "tags", "speed", "correctForDrops"));
            boolean hasBlocks = rule.has("blocks") && !array(resource, rule, "blocks", rulePath + ".blocks").isEmpty();
            boolean hasTags = rule.has("tags") && !array(resource, rule, "tags", rulePath + ".tags").isEmpty();
            if (!hasBlocks && !hasTags) throw invalid(resource, rulePath + ".blocks",
                "tool rule needs at least one block or tag");
            if (rule.has("blocks")) {
                List<String> blocks = strings(resource, rule.get("blocks"), rulePath + ".blocks", 128, 128);
                Set<String> seen = new HashSet<>();
                for (int blockIndex = 0; blockIndex < blocks.size(); blockIndex++) {
                    String block = blocks.get(blockIndex);
                    String blockPath = rulePath + ".blocks[" + blockIndex + "]";
                    namespaced(resource, blockPath, block);
                    if (!seen.add(block)) throw invalid(resource, blockPath, "tool block is duplicated");
                    if (Registry.BLOCK.get(NamespacedKey.fromString(block)) == null) {
                        throw invalid(resource, blockPath, "block is not registered on exact target");
                    }
                }
            }
            if (rule.has("tags")) {
                List<String> tags = strings(resource, rule.get("tags"), rulePath + ".tags", 128, 128);
                Set<String> seen = new HashSet<>();
                for (int tagIndex = 0; tagIndex < tags.size(); tagIndex++) {
                    String tag = tags.get(tagIndex);
                    String tagPath = rulePath + ".tags[" + tagIndex + "]";
                    namespaced(resource, tagPath, tag);
                    if (!seen.add(tag)) throw invalid(resource, tagPath, "tool tag is duplicated");
                    if (!Registry.BLOCK.hasTag(RegistryKey.BLOCK.tagKey(tag))) {
                        throw invalid(resource, tagPath, "block tag is not registered on exact target");
                    }
                }
            }
            if (rule.has("speed")) decimal(resource, rule, "speed", rulePath + ".speed", 0, 1_024);
            if (rule.has("correctForDrops")) bool(resource, rule, "correctForDrops", rulePath + ".correctForDrops");
        }
    }

    private static void validateRepairable(RuntimeResourceView resource, JsonObject value, String path)
        throws InvalidRuntimeResourceException {
        rejectUnknown(resource, value, path, Set.of("materials"));
        List<String> materials = strings(resource, value.get("materials"), path + ".materials", 32, 128);
        if (materials.isEmpty()) throw invalid(resource, path + ".materials", "repairable requires at least one material");
        Set<String> seen = new HashSet<>();
        for (int index = 0; index < materials.size(); index++) {
            String material = namespaced(resource, path + ".materials[" + index + "]", materials.get(index));
            String materialPath = path + ".materials[" + index + "]";
            if (!seen.add(material)) throw invalid(resource, materialPath, "repair material is duplicated");
            if (Registry.ITEM.get(NamespacedKey.fromString(material)) == null) {
                throw invalid(resource, materialPath, "item is not registered on exact target");
            }
        }
    }

    private static void validateAttributeModifiers(RuntimeResourceView resource, JsonArray values, String path)
        throws InvalidRuntimeResourceException {
        if (values.size() > 64) throw invalid(resource, path, "attribute modifier limit exceeded");
        Set<String> keys = new HashSet<>();
        for (int index = 0; index < values.size(); index++) {
            String entryPath = path + "[" + index + "]";
            JsonObject value = object(resource, values.get(index), entryPath);
            rejectUnknown(resource, value, entryPath, Set.of("key", "attribute", "amount", "operation", "slot"));
            String key = namespaced(resource, entryPath + ".key",
                string(resource, value, "key", entryPath + ".key", 128));
            if (key.startsWith("minecraft:")) {
                throw invalid(resource, entryPath + ".key", "minecraft attribute modifier keys are reserved");
            }
            if (!keys.add(key)) throw invalid(resource, entryPath + ".key", "duplicate attribute modifier key");
            String attributeKey = namespaced(resource, entryPath + ".attribute",
                string(resource, value, "attribute", entryPath + ".attribute", 128));
            if (Registry.ATTRIBUTE.get(NamespacedKey.fromString(attributeKey)) == null) {
                throw invalid(resource, entryPath + ".attribute", "attribute is not registered on exact target");
            }
            decimal(resource, value, "amount", entryPath + ".amount", -1_000_000, 1_000_000);
            oneOf(resource, string(resource, value, "operation", entryPath + ".operation", 32),
                entryPath + ".operation", Set.of("add-value", "add-multiplied-base", "add-multiplied-total"));
            oneOf(resource, string(resource, value, "slot", entryPath + ".slot", 32), entryPath + ".slot",
                Set.of("any", "main-hand", "off-hand", "head", "chest", "legs", "feet", "body"));
        }
    }

    private static void validateEnchantments(RuntimeResourceView resource, JsonObject values, String path)
        throws InvalidRuntimeResourceException {
        if (values.size() > 64) throw invalid(resource, path, "enchantment limit exceeded");
        Map<String, Enchantment> resolved = new java.util.LinkedHashMap<>();
        for (Map.Entry<String, JsonElement> entry : values.entrySet()) {
            String entryPath = path + "." + entry.getKey();
            String key = namespaced(resource, entryPath, entry.getKey());
            Enchantment enchantment = Registry.ENCHANTMENT.get(NamespacedKey.fromString(key));
            if (enchantment == null) {
                throw invalid(resource, entryPath, "enchantment is not registered on exact target");
            }
            int level = integer(resource, entry.getValue(), entryPath, 1, 255);
            if (level > enchantment.getMaxLevel()) {
                throw invalid(resource, entryPath, "enchantment level exceeds exact-target maximum");
            }
            for (Map.Entry<String, Enchantment> previous : resolved.entrySet()) {
                if (enchantment.conflictsWith(previous.getValue()) || previous.getValue().conflictsWith(enchantment)) {
                    throw invalid(resource, entryPath, "enchantment conflicts with " + previous.getKey());
                }
            }
            resolved.put(key, enchantment);
        }
    }

    private static void validateComponentValue(RuntimeResourceView resource, String path, String type, JsonElement value)
        throws InvalidRuntimeResourceException {
        boolean valid = switch (type) {
            case "boolean" -> value.isJsonPrimitive() && value.getAsJsonPrimitive().isBoolean();
            case "integer", "color" -> integral(value);
            case "decimal" -> number(value);
            case "text" -> text(value, 4_096);
            case "rich-text" -> text(value, 4_096) || stringArray(value, 64, 1_024);
            case "namespaced-key" -> value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
                && namespacedValue(value.getAsString());
            case "list" -> value.isJsonArray() && value.getAsJsonArray().size() <= 256;
            case "object" -> value.isJsonObject() && value.getAsJsonObject().size() <= 256;
            default -> false;
        };
        if (!valid) throw invalid(resource, path, "component value does not match type " + type);
        if ("color".equals(type) && (value.getAsInt() < 0 || value.getAsInt() > 0xffffff)) {
            throw invalid(resource, path, "color is outside RGB range");
        }
        boundedJson(resource, value, path);
    }

}
