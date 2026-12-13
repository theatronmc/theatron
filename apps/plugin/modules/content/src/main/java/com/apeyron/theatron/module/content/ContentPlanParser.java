package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;

final class ContentPlanParser {
    private ContentPlanParser() {}

    static ContentPlan parse(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        RecipeTagResolver cachedTags = cached(tagResolver);
        List<NormalizedContentItem> normalized = ContentItemRuntimeContract.parseAll(context, resources, cachedTags);
        Map<String, ContentPlan.ItemDefinition> items = new TreeMap<>();
        List<ContentPlan.ItemWithRecipes> sources = new ArrayList<>();
        List<ItemInteractionProgram> programs = new ArrayList<>();
        try {
            for (NormalizedContentItem item : normalized) {
                ParsedItem parsed = item(item, cachedTags);
                for (var binding : parsed.definition().interactionBindings()) {
                    programs.add(ItemInteractionProgram.capture(context, item.key(), binding.id(), binding.consumeOne()));
                }
                items.put(parsed.definition().key(), parsed.definition());
                sources.add(new ContentPlan.ItemWithRecipes(parsed.definition(), parsed.recipes()));
            }
            return new ContentPlan(
                context.acquiredDeploymentId(),
                context.presentationInputHash(),
                items,
                ContentPlan.recipesFrom(sources), programs);
        } catch (IllegalArgumentException error) {
            throw new InvalidRuntimeResourceException(error.getMessage());
        }
    }

    private static ParsedItem item(NormalizedContentItem normalized, RecipeTagResolver tags) {
        JsonObject body = normalized.body();
        JsonObject presentation = body.getAsJsonObject("presentation");
        ContentPlan.Presentation display = new ContentPlan.Presentation(
            presentation.get("key").getAsString(),
            presentation.get("name").getAsString(),
            presentation.has("lore") ? strings(presentation.getAsJsonArray("lore")) : List.of());
        ContentPlan.ItemDefinition definition = new ContentPlan.ItemDefinition(
            normalized.key(),
            normalized.carrierMaterial(),
            display,
            components(body.getAsJsonObject("dataComponents")),
            capabilities(body.getAsJsonArray("capabilities"), tags),
            persistentData(body.getAsJsonArray("persistentData")), normalized.interactions());
        return new ParsedItem(definition, recipes(normalized.key(), body.getAsJsonArray("recipes"), tags));
    }

    private static List<ContentPlan.ItemComponent> components(JsonObject source) {
        List<ContentPlan.ItemComponent> components = new ArrayList<>();
        for (Map.Entry<String, JsonElement> entry : source.entrySet()) {
            String key = entry.getKey();
            JsonObject wrapper = entry.getValue().getAsJsonObject();
            JsonElement value = wrapper.get("value");
            switch (key) {
                case "minecraft:max_stack_size", "minecraft:max_damage", "minecraft:damage", "minecraft:enchantable" ->
                    components.add(new ContentPlan.IntegerComponent(key, value.getAsInt()));
                case "minecraft:unbreakable" -> components.add(new ContentPlan.FlagComponent(key));
                case "minecraft:lore" -> components.add(new ContentPlan.RichTextComponent(
                    key, value.isJsonArray() ? strings(value.getAsJsonArray()) : List.of(value.getAsString())));
                case "minecraft:rarity", "minecraft:jukebox_playable", "minecraft:damage_resistant" ->
                    components.add(new ContentPlan.KeyComponent(key, value.getAsString()));
                case "minecraft:enchantment_glint_override" ->
                    components.add(new ContentPlan.BooleanComponent(key, value.getAsBoolean()));
                case "minecraft:food" -> components.add(food(key, value.getAsJsonObject()));
                case "minecraft:consumable" -> components.add(consumable(key, value.getAsJsonObject()));
                case "minecraft:use_remainder" ->
                    components.add(new ContentPlan.UseRemainderComponent(key, value.getAsString()));
                case "minecraft:use_cooldown" -> components.add(useCooldown(key, value.getAsJsonObject()));
                case "minecraft:equippable" -> components.add(equippable(key, value.getAsJsonObject()));
                case "minecraft:attribute_modifiers" ->
                    components.add(attributes(key, value.getAsJsonArray()));
                case "minecraft:enchantments" ->
                    components.add(enchantments(key, value.getAsJsonObject()));
                case "minecraft:tool" -> components.add(tool(key, value.getAsJsonObject()));
                case "minecraft:repairable" -> components.add(new ContentPlan.RepairableComponent(
                    key, strings(value.getAsJsonObject().getAsJsonArray("materials"))));
                default -> throw new IllegalArgumentException("unsupported component escaped validation: " + key);
            }
        }
        return List.copyOf(components);
    }

    private static ContentPlan.FoodComponent food(String key, JsonObject value) {
        return new ContentPlan.FoodComponent(
            key,
            value.get("nutrition").getAsInt(),
            value.get("saturation").getAsDouble(),
            value.has("canAlwaysEat") && value.get("canAlwaysEat").getAsBoolean());
    }

    private static ContentPlan.UseCooldownComponent useCooldown(String key, JsonObject value) {
        return new ContentPlan.UseCooldownComponent(key, value.get("seconds").getAsDouble(),
            value.has("group") ? Optional.of(value.get("group").getAsString()) : Optional.empty());
    }

    private static ContentPlan.ConsumableComponent consumable(String key, JsonObject value) {
        List<ContentPlan.ConsumeEffect> effects = new ArrayList<>();
        for (JsonElement raw : value.getAsJsonArray("effects")) {
            JsonObject effect = raw.getAsJsonObject();
            switch (effect.get("type").getAsString()) {
                case "apply-status-effects" -> {
                    List<ContentPlan.StatusEffect> statusEffects = new ArrayList<>();
                    for (JsonElement statusRaw : effect.getAsJsonArray("effects")) {
                        JsonObject status = statusRaw.getAsJsonObject();
                        statusEffects.add(new ContentPlan.StatusEffect(status.get("effect").getAsString(),
                            status.get("durationTicks").getAsInt(), status.get("amplifier").getAsInt(),
                            status.get("ambient").getAsBoolean(), status.get("particles").getAsBoolean(),
                            status.get("icon").getAsBoolean()));
                    }
                    effects.add(new ContentPlan.ApplyStatusEffects(statusEffects, effect.get("probability").getAsDouble()));
                }
                case "remove-status-effects" -> effects.add(new ContentPlan.RemoveStatusEffects(strings(effect.getAsJsonArray("effects"))));
                case "clear-all-status-effects" -> effects.add(new ContentPlan.ClearAllStatusEffects());
                case "teleport-randomly" -> effects.add(new ContentPlan.TeleportRandomly(effect.get("diameter").getAsDouble()));
                case "play-sound" -> effects.add(new ContentPlan.PlaySound(effect.get("sound").getAsString()));
                default -> throw new IllegalArgumentException("unsupported consumption effect escaped validation");
            }
        }
        return new ContentPlan.ConsumableComponent(key, value.get("consumeSeconds").getAsDouble(),
            enumValue(ContentPlan.UseAnimation.class, value.get("animation").getAsString()),
            value.get("sound").getAsString(), value.get("particles").getAsBoolean(), effects);
    }

    private static ContentPlan.EquippableComponent equippable(String key, JsonObject value) {
        return new ContentPlan.EquippableComponent(
            key,
            enumValue(ContentPlan.EquipmentSlot.class, value.get("slot").getAsString()),
            value.has("model") ? Optional.of(value.get("model").getAsString()) : Optional.empty());
    }

    private static ContentPlan.AttributeModifiersComponent attributes(String key, JsonArray values) {
        List<ContentPlan.AttributeModifier> modifiers = new ArrayList<>();
        for (JsonElement raw : values) {
            JsonObject value = raw.getAsJsonObject();
            modifiers.add(new ContentPlan.AttributeModifier(
                value.get("key").getAsString(),
                value.get("attribute").getAsString(),
                value.get("amount").getAsDouble(),
                enumValue(ContentPlan.AttributeOperation.class, value.get("operation").getAsString()),
                enumValue(ContentPlan.EquipmentSlot.class, value.get("slot").getAsString())));
        }
        return new ContentPlan.AttributeModifiersComponent(key, modifiers);
    }

    private static ContentPlan.EnchantmentsComponent enchantments(String key, JsonObject value) {
        Map<String, Integer> enchantments = new TreeMap<>();
        for (Map.Entry<String, JsonElement> entry : value.entrySet()) {
            enchantments.put(entry.getKey(), entry.getValue().getAsInt());
        }
        return new ContentPlan.EnchantmentsComponent(key, enchantments);
    }

    private static ContentPlan.ToolComponent tool(String key, JsonObject value) {
        List<ContentPlan.ToolRule> rules = new ArrayList<>();
        for (JsonElement raw : value.getAsJsonArray("rules")) {
            JsonObject rule = raw.getAsJsonObject();
            rules.add(new ContentPlan.ToolRule(
                rule.has("blocks") ? strings(rule.getAsJsonArray("blocks")) : List.of(),
                rule.has("tags") ? strings(rule.getAsJsonArray("tags")) : List.of(),
                rule.has("speed") ? Optional.of(rule.get("speed").getAsDouble()) : Optional.empty(),
                rule.has("correctForDrops") ? Optional.of(rule.get("correctForDrops").getAsBoolean()) : Optional.empty()));
        }
        return new ContentPlan.ToolComponent(key, value.get("defaultMiningSpeed").getAsDouble(),
            value.get("damagePerBlock").getAsInt(), rules);
    }

    private static List<ContentPlan.CapabilityDefinition> capabilities(
        JsonArray source,
        RecipeTagResolver tags
    ) {
        List<ContentPlan.CapabilityDefinition> capabilities = new ArrayList<>();
        for (JsonElement raw : source) {
            JsonObject capability = raw.getAsJsonObject();
            String id = capability.get("id").getAsString();
            JsonObject config = capability.getAsJsonObject("config");
            // The runtime contract refuses every retired capability first; none is ever parsed into a plan.
            if (ContentItemRuntimeContract.RETIRED_CAPABILITIES.containsKey(id))
                throw new IllegalArgumentException("retired capability escaped validation: " + id);
            switch (id) {
                // The profile is the only furniture version the runtime contract lets through.
                case ContentFurnitureProfile.ID -> {
                    int version = capability.get("version").getAsInt();
                    if (version != ContentFurnitureProfile.VERSION)
                        throw new IllegalArgumentException("retired capability version escaped validation: " + id + " v" + version);
                    capabilities.add(ContentFurnitureProfile.parse(capability, tags));
                }
                case "theatron:backpack" ->
                    capabilities.add(new ContentPlan.BackpackCapability(id, config.get("rows").getAsInt()));
                case "theatron:repair-action" -> capabilities.add(new ContentPlan.RepairActionCapability(
                    id, config.get("bindingId").getAsString(), config.get("materialKey").getAsString(),
                    config.get("restoreAmount").getAsInt()));
                case "theatron:charges" ->
                    capabilities.add(new ContentPlan.ChargeCapability(id, config.get("maximum").getAsInt(),
                        config.has("exhaustion") ? enumValue(ContentPlan.ChargeExhaustion.class, config.get("exhaustion").getAsString())
                            : ContentPlan.ChargeExhaustion.INERT));
                case "theatron:vanilla-policy" -> {
                    java.util.EnumSet<ContentPlan.VanillaTransformation> denied =
                        java.util.EnumSet.noneOf(ContentPlan.VanillaTransformation.class);
                    for (String transformation : strings(config.getAsJsonArray("deniedTransformations"))) {
                        denied.add(enumValue(ContentPlan.VanillaTransformation.class, transformation));
                    }
                    capabilities.add(new ContentPlan.VanillaPolicyCapability(
                        id,
                        config.get("allowInVanillaRecipes").getAsBoolean(),
                        config.get("preventRenaming").getAsBoolean(),
                        config.get("disableVanillaInteractions").getAsBoolean(),
                        config.get("breaksFromCactus").getAsBoolean(),
                        config.get("canStripLogs").getAsBoolean(),
                        config.get("compostable").getAsBoolean(),
                        config.get("piglinsIgnoreWhenEquipped").getAsBoolean(),
                        denied));
                }
                case "theatron:soulbound" -> capabilities.add(new ContentPlan.SoulboundCapability(
                    id, config.get("loseChance").getAsDouble()));
                case "theatron:smelting" -> capabilities.add(new ContentPlan.SmeltingCapability(id));
                case "theatron:equipped-effects" -> {
                    List<ContentPlan.EquippedEffect> effects = new ArrayList<>();
                    for (JsonElement entry : config.getAsJsonArray("effects")) {
                        JsonObject effect = entry.getAsJsonObject();
                        effects.add(new ContentPlan.EquippedEffect(effect.get("effect").getAsString(),
                            effect.get("amplifier").getAsInt(), effect.get("ambient").getAsBoolean(),
                            effect.get("particles").getAsBoolean(), effect.get("icon").getAsBoolean()));
                    }
                    EnumSet<ContentPlan.EquipmentSlot> slots = EnumSet.noneOf(ContentPlan.EquipmentSlot.class);
                    for (String slot : strings(config.getAsJsonArray("slots")))
                        slots.add(enumValue(ContentPlan.EquipmentSlot.class, slot));
                    capabilities.add(new ContentPlan.EquippedEffectsCapability(id, effects, slots,
                        config.has("fullSet") ? java.util.Optional.of(config.get("fullSet").getAsString())
                            : java.util.Optional.empty()));
                }
                case "theatron:bedrock-breaking" -> capabilities.add(new ContentPlan.BedrockBreakingCapability(id,
                    java.util.Set.copyOf(strings(config.getAsJsonArray("materials"))), config.get("breakTicks").getAsInt(),
                    java.util.Set.copyOf(strings(config.getAsJsonArray("worlds"))),
                    java.util.Set.copyOf(strings(config.getAsJsonArray("regions"))),
                    config.get("floorLayers").getAsInt(), config.get("ceilingLayers").getAsInt(),
                    config.get("dropChance").getAsDouble(), config.get("toolDamage").getAsInt()));
                case ToolClassCapability.ID ->
                    capabilities.add(new ToolClassCapability(id, config.get("classKey").getAsString()));
                case ContentBlockProfile.ID -> capabilities.add(ContentBlockProfile.parse(capability, tags));
                default -> throw new IllegalArgumentException("unsupported capability escaped validation: " + id);
            }
        }
        return List.copyOf(capabilities);
    }

    private static List<ContentPlan.RecipeDefinition> recipes(
        String resultItemKey,
        JsonArray source,
        RecipeTagResolver tags
    ) {
        List<ContentPlan.RecipeDefinition> recipes = new ArrayList<>();
        for (JsonElement raw : source) {
            JsonObject recipe = raw.getAsJsonObject();
            String key = recipe.get("key").getAsString();
            int amount = recipe.get("resultAmount").getAsInt();
            String permission = recipe.has("permission") ? recipe.get("permission").getAsString() : null;
            switch (recipe.get("type").getAsString()) {
                case "shaped" -> {
                    Map<Character, ContentPlan.Ingredient> ingredients = new LinkedHashMap<>();
                    for (Map.Entry<String, JsonElement> entry : recipe.getAsJsonObject("ingredients").entrySet()) {
                        ingredients.put(entry.getKey().charAt(0), ingredient(entry.getValue().getAsJsonObject(), 1, tags));
                    }
                    recipes.add(new ContentPlan.ShapedRecipeDefinition(
                        key, resultItemKey, amount, permission,
                        strings(recipe.getAsJsonArray("shape")), ingredients));
                }
                case "shapeless" -> {
                    List<ContentPlan.Ingredient> ingredients = new ArrayList<>();
                    for (JsonElement ingredient : recipe.getAsJsonArray("ingredients")) {
                        JsonObject value = ingredient.getAsJsonObject();
                        ingredients.add(ingredient(value, value.has("amount") ? value.get("amount").getAsInt() : 1, tags));
                    }
                    recipes.add(new ContentPlan.ShapelessRecipeDefinition(
                        key, resultItemKey, amount, permission, ingredients));
                }
                case "cooking" -> recipes.add(new ContentPlan.CookingRecipeDefinition(
                    key,
                    resultItemKey,
                    amount,
                    permission,
                    enumValue(ContentPlan.CookingStation.class, recipe.get("station").getAsString()),
                    ingredient(recipe.getAsJsonObject("ingredient"), 1, tags),
                    recipe.get("experience").getAsDouble(),
                    recipe.get("cookingTime").getAsInt()));
                case "stonecutting" -> recipes.add(new ContentPlan.StonecuttingRecipeDefinition(
                    key, resultItemKey, amount, permission,
                    ingredient(recipe.getAsJsonObject("ingredient"), 1, tags)));
                default -> throw new IllegalArgumentException("unsupported recipe escaped validation");
            }
        }
        return List.copyOf(recipes);
    }

    private static ContentPlan.Ingredient ingredient(JsonObject source, int amount, RecipeTagResolver tags) {
        return switch (source.get("type").getAsString()) {
            case "material" -> new ContentPlan.MaterialIngredient(source.get("material").getAsString(), amount);
            case "content" -> new ContentPlan.ContentIngredient(source.get("contentKey").getAsString(), amount);
            case "tag" -> {
                String tag = source.get("tag").getAsString();
                List<String> resolved = tags.resolve(tag).stream().sorted().toList();
                yield new ContentPlan.TagIngredient(tag, resolved, amount);
            }
            default -> throw new IllegalArgumentException("unsupported ingredient escaped validation");
        };
    }

    private static List<ContentPlan.PersistentValue> persistentData(JsonArray source) {
        List<ContentPlan.PersistentValue> values = new ArrayList<>();
        for (JsonElement raw : source) {
            JsonObject value = raw.getAsJsonObject();
            values.add(new ContentPlan.PersistentValue(
                value.get("key").getAsString(),
                enumValue(ContentPlan.PersistentType.class, value.get("type").getAsString()),
                value.get("value")));
        }
        return List.copyOf(values);
    }

    private static List<String> strings(JsonArray values) {
        List<String> result = new ArrayList<>();
        values.forEach(value -> result.add(value.getAsString()));
        return List.copyOf(result);
    }

    private static int integer(JsonObject value, String key, int fallback) {
        return value.has(key) ? value.get(key).getAsInt() : fallback;
    }

    private static <T extends Enum<T>> T enumValue(Class<T> type, String wireName) {
        return Enum.valueOf(type, wireName.replace('-', '_').toUpperCase(Locale.ROOT));
    }

    private static RecipeTagResolver cached(RecipeTagResolver resolver) {
        Map<String, List<String>> itemCache = new HashMap<>();
        Map<String, List<String>> blockCache = new HashMap<>();
        return new RecipeTagResolver() {
            @Override
            public List<String> resolve(String tag) {
                return itemCache.computeIfAbsent(tag, key -> copy(
                    resolver == null ? null : resolver.resolve(key)));
            }

            @Override
            public List<String> resolveSupportBlocks(String tag) {
                return blockCache.computeIfAbsent(tag, key -> copy(
                    resolver == null ? null : resolver.resolveSupportBlocks(key)));
            }

            private List<String> copy(List<String> resolved) {
                return resolved == null ? List.of() : List.copyOf(resolved);
            }
        };
    }

    private record ParsedItem(ContentPlan.ItemDefinition definition, List<ContentPlan.RecipeDefinition> recipes) {}
}
