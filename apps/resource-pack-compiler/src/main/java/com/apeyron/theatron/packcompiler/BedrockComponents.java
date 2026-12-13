package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.Map;
import java.util.Set;

/**
 * Theatron's typed data components (shared-types `resource-pack-validation.ts`) as the vanilla component JSON a Geyser v2
 * definition reads, limited to the components Geyser translates. Values Geyser refuses are adjusted to the nearest it
 * accepts, so one component never costs the whole definition.
 */
final class BedrockComponents {
    /** Java animations Geyser has no counterpart for (`toot_horn`, `bundle`) play none. */
    private static final Map<String, String> ANIMATIONS = Map.of(
        "none", "none", "eat", "eat", "drink", "drink", "block", "block", "bow", "bow", "spear", "spear",
        "crossbow", "crossbow", "spyglass", "spyglass", "brush", "brush");
    /** Geyser requires a positive consumption time; Java's instant use is one tick. */
    private static final double INSTANT_SECONDS = 0.05;

    private BedrockComponents() {}

    /** The translated components; a wearable part the Bedrock item cannot carry adds its reason to `reasons`. */
    static JsonObject translate(String material, JsonObject components, Set<String> reasons) {
        JsonObject translated = new JsonObject();
        for (String key : BedrockCoverage.TRANSLATED_COMPONENTS) {
            JsonObject component = BedrockCoverage.component(components, key);
            if (component == null) continue;
            JsonElement value = component.get("value");
            switch (key) {
                case "minecraft:consumable" -> translated.add(key, consumable(value.getAsJsonObject()));
                case "minecraft:enchantable" -> {
                    JsonObject enchantable = new JsonObject();
                    enchantable.add("value", value);
                    translated.add(key, enchantable);
                }
                case "minecraft:equippable" -> {
                    if (!BedrockCoverage.wearable(material, components)) reasons.add(BedrockCoverage.NOT_WEARABLE);
                    else if (BedrockCoverage.worn(material, components)) {
                        JsonObject equippable = new JsonObject();
                        equippable.add("slot", value.getAsJsonObject().get("slot"));
                        translated.add(key, equippable);
                    }
                }
                case "minecraft:food" -> translated.add(key, food(value.getAsJsonObject()));
                case "minecraft:repairable" -> {
                    JsonObject repairable = new JsonObject();
                    repairable.add("items", value.getAsJsonObject().getAsJsonArray("materials").deepCopy());
                    translated.add(key, repairable);
                }
                case "minecraft:tool" -> translated.add(key, tool(value.getAsJsonObject()));
                case "minecraft:use_cooldown" -> {
                    JsonObject cooldown = useCooldown(value.getAsJsonObject());
                    if (cooldown != null) translated.add(key, cooldown);
                }
                default -> translated.add(key, value.deepCopy());
            }
        }
        return translated;
    }

    private static JsonObject consumable(JsonObject value) {
        JsonObject consumable = new JsonObject();
        double seconds = value.get("consumeSeconds").getAsDouble();
        consumable.add("consume_seconds", seconds > 0 ? value.get("consumeSeconds") : BedrockGeometry.number(INSTANT_SECONDS));
        consumable.addProperty("animation", ANIMATIONS.getOrDefault(value.get("animation").getAsString(), "none"));
        return consumable;
    }

    private static JsonObject food(JsonObject value) {
        JsonObject food = new JsonObject();
        food.add("nutrition", value.get("nutrition"));
        food.add("saturation", value.get("saturation"));
        food.addProperty("can_always_eat", value.has("canAlwaysEat") && value.get("canAlwaysEat").getAsBoolean());
        return food;
    }

    /** Geyser takes break speeds from the live stack's `tool`; the rules are written in Java's shape all the same. */
    private static JsonObject tool(JsonObject value) {
        JsonArray rules = new JsonArray();
        for (JsonElement entry : value.getAsJsonArray("rules")) {
            JsonObject rule = entry.getAsJsonObject();
            if (rule.has("blocks") && !rule.getAsJsonArray("blocks").isEmpty()) rules.add(rule(rule, rule.getAsJsonArray("blocks").deepCopy()));
            if (rule.has("tags")) for (JsonElement tag : rule.getAsJsonArray("tags")) rules.add(rule(rule, new JsonPrimitive("#" + tag.getAsString())));
        }
        JsonObject tool = new JsonObject();
        tool.add("rules", rules);
        tool.add("default_mining_speed", value.get("defaultMiningSpeed"));
        tool.add("damage_per_block", value.get("damagePerBlock"));
        return tool;
    }

    private static JsonObject rule(JsonObject source, JsonElement blocks) {
        JsonObject rule = new JsonObject();
        rule.add("blocks", blocks);
        if (source.has("speed")) rule.add("speed", source.get("speed"));
        if (source.has("correctForDrops")) rule.add("correct_for_drops", source.get("correctForDrops"));
        return rule;
    }

    /** A zero cooldown is no cooldown; Geyser refuses one. */
    private static JsonObject useCooldown(JsonObject value) {
        if (value.get("seconds").getAsDouble() <= 0) return null;
        JsonObject cooldown = new JsonObject();
        cooldown.add("seconds", value.get("seconds"));
        if (value.has("group")) cooldown.add("cooldown_group", value.get("group"));
        return cooldown;
    }
}
