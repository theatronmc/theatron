package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.Material;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

final class ItemRecipeContract {
    private static final java.util.regex.Pattern PERMISSION =
        java.util.regex.Pattern.compile("[a-zA-Z0-9.*_-]{1,128}");

    private ItemRecipeContract() {}

    static void validate(
        RuntimeResourceView resource,
        JsonArray recipes,
        Set<String> itemKeys,
        RecipeTagResolver tagResolver,
        int resultCapacity
    ) throws InvalidRuntimeResourceException {
        if (recipes.size() > 32) throw invalid(resource, "body.recipes", "recipe limit exceeded");
        Set<String> keys = new HashSet<>();
        for (int index = 0; index < recipes.size(); index++) {
            String path = "body.recipes[" + index + "]";
            JsonObject recipe = object(resource, recipes.get(index), path);
            String key = namespaced(resource, path + ".key", string(resource, recipe, "key", path + ".key", 128));
            if (!keys.add(key)) throw invalid(resource, path + ".key", "duplicate recipe key");
            String type = string(resource, recipe, "type", path + ".type", 32);
            if (recipe.has("permission")) {
                String permission = string(resource, recipe, "permission", path + ".permission", 128);
                if (!PERMISSION.matcher(permission).matches()) {
                    throw invalid(resource, path + ".permission", "recipe permission is invalid");
                }
            }
            int resultAmount = integer(resource, recipe, "resultAmount", path + ".resultAmount", 1, 64);
            if (resultAmount > resultCapacity) {
                throw invalid(resource, path + ".resultAmount",
                    "result amount exceeds the item stack capacity of " + resultCapacity);
            }
            switch (type) {
                case "shaped" -> shapedRecipe(resource, recipe, path, itemKeys, tagResolver);
                case "shapeless" -> ingredientArray(resource, recipe.get("ingredients"), path + ".ingredients", 9, itemKeys, tagResolver);
                case "cooking" -> {
                    oneOf(resource, string(resource, recipe, "station", path + ".station", 32), path + ".station",
                        Set.of("furnace", "blasting", "smoking", "campfire"));
                    ingredient(resource, recipe.get("ingredient"), path + ".ingredient", itemKeys, tagResolver);
                    decimal(resource, recipe, "experience", path + ".experience", 0, 1_000);
                    integer(resource, recipe, "cookingTime", path + ".cookingTime", 1, 72_000);
                }
                case "stonecutting" -> ingredient(resource, recipe.get("ingredient"), path + ".ingredient", itemKeys, tagResolver);
                default -> throw invalid(resource, path + ".type", "recipe type is not supported: " + type);
            }
        }
    }

    private static void shapedRecipe(
        RuntimeResourceView resource,
        JsonObject recipe,
        String path,
        Set<String> itemKeys,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        List<String> shape = strings(resource, recipe.get("shape"), path + ".shape", 3, 3);
        if (shape.isEmpty()) throw invalid(resource, path + ".shape", "shape must not be empty");
        int width = shape.getFirst().length();
        if (width < 1 || shape.stream().anyMatch(row -> row.length() != width)) {
            throw invalid(resource, path + ".shape", "shape rows must have equal width");
        }
        JsonObject ingredients = object(resource, recipe, "ingredients", path + ".ingredients");
        Set<String> symbols = new HashSet<>();
        shape.forEach(row -> row.chars().filter(symbol -> symbol != ' ').forEach(symbol -> symbols.add(String.valueOf((char) symbol))));
        if (!symbols.equals(ingredients.keySet())) throw invalid(resource, path + ".ingredients", "shape symbols and ingredients do not match");
        for (Map.Entry<String, JsonElement> entry : ingredients.entrySet()) {
            if (entry.getKey().length() != 1) throw invalid(resource, path + ".ingredients", "ingredient symbols must be one character");
            ingredient(resource, entry.getValue(), path + ".ingredients." + entry.getKey(), itemKeys, tagResolver);
        }
    }

    private static void ingredientArray(
        RuntimeResourceView resource,
        JsonElement value,
        String path,
        int max,
        Set<String> itemKeys,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        JsonArray array = array(resource, value, path);
        if (array.isEmpty() || array.size() > max) throw invalid(resource, path, "ingredient count is outside the supported range");
        int expandedCount = 0;
        for (int index = 0; index < array.size(); index++) {
            JsonObject ingredient = object(resource, array.get(index), path + "[" + index + "]");
            int amount = ingredient.has("amount")
                ? integer(resource, ingredient, "amount", path + "[" + index + "].amount", 1, 64)
                : 1;
            JsonObject copy = ingredient.deepCopy();
            copy.remove("amount");
            ingredient(resource, copy, path + "[" + index + "]", itemKeys, tagResolver);
            expandedCount += amount;
            if (expandedCount > max) {
                throw invalid(resource, path, "expanded ingredient count exceeds " + max);
            }
        }
    }

    private static void ingredient(
        RuntimeResourceView resource,
        JsonElement value,
        String path,
        Set<String> itemKeys,
        RecipeTagResolver tagResolver
    ) throws InvalidRuntimeResourceException {
        JsonObject ingredient = object(resource, value, path);
        String type = string(resource, ingredient, "type", path + ".type", 32);
        switch (type) {
            case "material" -> {
                rejectUnknown(resource, ingredient, path, Set.of("type", "material"));
                String material = namespaced(resource, path + ".material",
                    string(resource, ingredient, "material", path + ".material", 128));
                if (!material.startsWith("minecraft:")) throw invalid(resource, path + ".material", "material must use the minecraft namespace");
                Material resolved = Material.matchMaterial(material);
                if (!validItemMaterial(resolved)) {
                    throw invalid(resource, path + ".material", "material is not an item on this exact target");
                }
            }
            case "content" -> {
                rejectUnknown(resource, ingredient, path, Set.of("type", "contentKey"));
                String contentKey = namespaced(resource, path + ".contentKey",
                    string(resource, ingredient, "contentKey", path + ".contentKey", 128));
                if (!itemKeys.contains(contentKey)) throw invalid(resource, path + ".contentKey", "content item reference does not exist");
            }
            case "tag" -> {
                rejectUnknown(resource, ingredient, path, Set.of("type", "tag"));
                String tag = namespaced(resource, path + ".tag", string(resource, ingredient, "tag", path + ".tag", 128));
                List<String> resolved = tagResolver == null ? null : tagResolver.resolve(tag);
                if (resolved == null || resolved.isEmpty() || resolved.size() > 256) {
                    throw invalid(resource, path + ".tag", "tag must resolve to 1..256 target entries");
                }
                Set<String> unique = new HashSet<>();
                for (String material : resolved) {
                    Material targetMaterial = Material.matchMaterial(material);
                    if (!namespacedValue(material) || !material.startsWith("minecraft:")
                        || !validItemMaterial(targetMaterial) || !unique.add(material)) {
                        throw invalid(resource, path + ".tag", "tag expansion contains an invalid target material");
                    }
                }
            }
            default -> throw invalid(resource, path + ".type", "ingredient type is not supported: " + type);
        }
    }

}
