package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.inventory.BlastingRecipe;
import org.bukkit.inventory.CampfireRecipe;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.Recipe;
import org.bukkit.inventory.RecipeChoice;
import org.bukkit.inventory.ShapedRecipe;
import org.bukkit.inventory.ShapelessRecipe;
import org.bukkit.inventory.SmokingRecipe;
import org.bukkit.inventory.StonecuttingRecipe;

import java.util.List;
import java.util.Objects;

/** Translates the normalized recipe matrix into registrations owned by the Content deployment. */
final class BukkitContentRecipePlatform implements ContentRecipeRegistry.RecipePlatform {
    private final ContentItemFactory items;

    BukkitContentRecipePlatform(ContentItemFactory items) {
        this.items = Objects.requireNonNull(items, "content item factory");
    }

    @Override
    public void add(NamespacedKey key, ContentPlan.RecipeDefinition definition, ContentPlan plan) {
        if (Bukkit.getRecipe(key) != null) {
            throw new IllegalStateException("recipe key is already registered: " + key);
        }
        Recipe recipe = translate(key, definition, plan);
        if (!Bukkit.addRecipe(recipe)) {
            throw new IllegalStateException("recipe registration was refused: " + key);
        }
    }

    @Override
    public void remove(NamespacedKey key) {
        Bukkit.removeRecipe(key);
    }

    /** Package-visible so the cooking agreement matrix runs against the registrations Paper actually holds. */
    Recipe translate(
        NamespacedKey key,
        ContentPlan.RecipeDefinition definition,
        ContentPlan plan
    ) {
        ItemStack result = item(plan, definition.resultItemKey(), definition.resultAmount());
        if (definition instanceof ContentPlan.ShapedRecipeDefinition shaped) {
            ShapedRecipe recipe = new ShapedRecipe(key, result).shape(shaped.shape().toArray(String[]::new));
            shaped.ingredients().forEach((symbol, ingredient) ->
                recipe.setIngredient(symbol, choice(ingredient, plan)));
            return recipe;
        }
        if (definition instanceof ContentPlan.ShapelessRecipeDefinition shapeless) {
            ShapelessRecipe recipe = new ShapelessRecipe(key, result);
            int expandedCount = shapeless.ingredients().stream().mapToInt(ContentPlan.Ingredient::amount).sum();
            if (expandedCount > 9) {
                throw new IllegalArgumentException("prepared shapeless recipe exceeds 9 ingredients: " + key);
            }
            for (ContentPlan.Ingredient ingredient : shapeless.ingredients()) {
                RecipeChoice choice = choice(ingredient, plan);
                for (int index = 0; index < ingredient.amount(); index++) recipe.addIngredient(choice);
            }
            return recipe;
        }
        if (definition instanceof ContentPlan.CookingRecipeDefinition cooking) {
            RecipeChoice ingredient = choice(cooking.ingredient(), plan);
            float experience = (float) cooking.experience();
            return switch (cooking.station()) {
                case FURNACE -> new FurnaceRecipe(key, result, ingredient, experience, cooking.cookingTime());
                case BLASTING -> new BlastingRecipe(key, result, ingredient, experience, cooking.cookingTime());
                case SMOKING -> new SmokingRecipe(key, result, ingredient, experience, cooking.cookingTime());
                case CAMPFIRE -> new CampfireRecipe(key, result, ingredient, experience, cooking.cookingTime());
            };
        }
        if (definition instanceof ContentPlan.StonecuttingRecipeDefinition stonecutting) {
            return new StonecuttingRecipe(key, result, choice(stonecutting.ingredient(), plan));
        }
        throw new IllegalArgumentException("unsupported prepared recipe: " + definition.getClass().getName());
    }

    private RecipeChoice choice(ContentPlan.Ingredient ingredient, ContentPlan plan) {
        if (ingredient instanceof ContentPlan.MaterialIngredient material) {
            return new RecipeChoice.MaterialChoice(requireMaterial(material.material()));
        }
        if (ingredient instanceof ContentPlan.ContentIngredient content) {
            // Deliberately the carrier material, not an ExactChoice of a freshly built stack. The
            // server turns an exact choice into a lookup keyed on the full component map, so a
            // granted stack stops matching the moment it is renamed, damaged, or issued under an
            // earlier plan revision. The wide choice makes the native preview appear;
            // BukkitContentCraftListener narrows it back to the declared Resource Key.
            ContentPlan.ItemDefinition definition = plan.items().get(content.contentKey());
            if (definition == null) {
                throw new IllegalArgumentException("missing prepared content item: " + content.contentKey());
            }
            return new RecipeChoice.MaterialChoice(requireMaterial(definition.carrierMaterial()));
        }
        if (ingredient instanceof ContentPlan.TagIngredient tag) {
            List<Material> materials = tag.resolvedMaterials().stream()
                .map(BukkitContentRecipePlatform::requireMaterial)
                .toList();
            return new RecipeChoice.MaterialChoice(materials);
        }
        throw new IllegalArgumentException("unsupported prepared ingredient: " + ingredient.getClass().getName());
    }

    private ItemStack item(ContentPlan plan, String key, int amount) {
        ContentPlan.ItemDefinition definition = plan.items().get(key);
        if (definition == null) throw new IllegalArgumentException("missing prepared content item: " + key);
        ItemStack stack = items.create(plan, definition, amount);
        if (stack.getAmount() != amount) {
            throw new IllegalArgumentException("prepared recipe result amount exceeds item capacity: " + key);
        }
        return stack;
    }

    private static Material requireMaterial(String key) {
        Material material = Material.matchMaterial(key);
        if (material == null || material.isAir() || material.isLegacy() || !material.isItem()) {
            throw new IllegalArgumentException("invalid prepared recipe material: " + key);
        }
        return material;
    }
}
