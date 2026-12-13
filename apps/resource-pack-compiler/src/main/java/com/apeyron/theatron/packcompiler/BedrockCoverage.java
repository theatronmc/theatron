package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

/**
 * The Bedrock Coverage rules the compiler acts on (ADR-0152 §6), mirroring shared-types `bedrock-coverage.ts`.
 * BedrockPackTest pins the constants to `fixtures/bedrock-coverage/contract.json`, which the TypeScript rules read too.
 */
final class BedrockCoverage {
    static final Set<String> MAPPED_VARIANTS = Set.of("cast", "charged", "damaged", "firework");
    static final List<String> TRANSLATED_COMPONENTS = List.of(
        "minecraft:consumable", "minecraft:enchantable", "minecraft:enchantment_glint_override", "minecraft:equippable",
        "minecraft:food", "minecraft:max_damage", "minecraft:max_stack_size", "minecraft:repairable", "minecraft:tool",
        "minecraft:use_cooldown");
    static final String PULLING = "The drawing animation doesn't show on Bedrock.";
    static final String BLOCKING = "The blocking look doesn't show on Bedrock.";
    static final String NOT_WEARABLE = "Can't be worn on Bedrock.";
    static final String WORN_ICON = "Shows as its icon in hand on Bedrock: it can be worn.";
    static final Map<String, String> REASONS = Map.of(
        "pulling", PULLING, "blocking", BLOCKING, "notWearable", NOT_WEARABLE, "wornIcon", WORN_ICON);

    /** The equipment slots a Bedrock item can be worn in; a hand or `any` slot is dropped. */
    static final Set<String> WORN_SLOTS = Set.of("head", "chest", "legs", "feet", "body");

    /** shared-types `DAMAGEABLE_ITEM_CARRIERS`: vanilla items with durability. */
    static final Set<String> DAMAGEABLE_CARRIERS = Set.copyOf(Stream.of(
        Stream.of("wooden", "stone", "iron", "golden", "diamond", "netherite")
            .flatMap(tier -> Stream.of("sword", "pickaxe", "axe", "shovel", "hoe").map(tool -> "minecraft:" + tier + "_" + tool)),
        Stream.of("leather", "chainmail", "iron", "golden", "diamond", "netherite")
            .flatMap(tier -> Stream.of("helmet", "chestplate", "leggings", "boots").map(piece -> "minecraft:" + tier + "_" + piece)),
        Stream.of("minecraft:turtle_helmet", "minecraft:elytra", "minecraft:bow", "minecraft:crossbow", "minecraft:trident",
            "minecraft:mace", "minecraft:shield", "minecraft:fishing_rod", "minecraft:flint_and_steel", "minecraft:shears",
            "minecraft:brush", "minecraft:carrot_on_a_stick", "minecraft:warped_fungus_on_a_stick")
    ).flatMap(stream -> stream).toList());

    private BedrockCoverage() {}

    /** The reason a variant state is left out of the Bedrock Pack, or null when it is mapped or has no player-visible loss. */
    static String variantReason(String state) {
        return switch (state) {
            case "pulling" -> PULLING;
            case "blocking" -> BLOCKING;
            default -> null;
        };
    }

    /** A wearable Bedrock item must stack to one (MCPE-176931). */
    static boolean wearable(String material, JsonObject components) {
        JsonObject maxStack = component(components, "minecraft:max_stack_size");
        if (maxStack != null && "integer".equals(type(maxStack))) return maxStack.get("value").getAsInt() == 1;
        if (DAMAGEABLE_CARRIERS.contains(material)) return true;
        JsonObject maxDamage = component(components, "minecraft:max_damage");
        if (maxDamage == null || !"integer".equals(type(maxDamage))) return false;
        double durability = maxDamage.get("value").getAsDouble();
        return durability > 0 && durability == Math.rint(durability);
    }

    /** The Bedrock item keeps its equippable: a worn slot, on an Item that is wearable. */
    static boolean worn(String material, JsonObject components) {
        JsonObject equippable = component(components, "minecraft:equippable");
        if (equippable == null || !equippable.has("value") || !equippable.get("value").isJsonObject()) return false;
        JsonElement slot = equippable.getAsJsonObject("value").get("slot");
        return slot != null && slot.isJsonPrimitive() && WORN_SLOTS.contains(slot.getAsString()) && wearable(material, components);
    }

    static JsonObject component(JsonObject components, String key) {
        JsonElement value = components.get(key);
        return value != null && value.isJsonObject() ? value.getAsJsonObject() : null;
    }

    private static String type(JsonObject component) {
        JsonElement type = component.get("type");
        return type != null && type.isJsonPrimitive() ? type.getAsString() : null;
    }
}
