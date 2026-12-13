package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.inventory.BlastingRecipe;
import org.bukkit.inventory.CampfireRecipe;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.RecipeChoice;
import org.bukkit.inventory.ShapedRecipe;
import org.bukkit.inventory.ShapelessRecipe;
import org.bukkit.inventory.SmokingRecipe;
import org.bukkit.inventory.StonecuttingRecipe;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertSame;

final class BukkitContentRecipePlatformTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void installsEveryNormalizedRecipeFamilyAndRemovesOnlyOwnedKeys() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentRecipeRegistry registry = new ContentRecipeRegistry(
            new BukkitContentRecipePlatform(items()));

        registry.install(plan);

        ShapedRecipe shaped = assertInstanceOf(ShapedRecipe.class,
            Bukkit.getRecipe(key("theatron:lightning_sword_shaped")));
        RecipeChoice.MaterialChoice logs = assertInstanceOf(
            RecipeChoice.MaterialChoice.class, shaped.getChoiceMap().get('A'));
        assertEquals(java.util.Set.of(Material.OAK_LOG, Material.BIRCH_LOG, Material.SPRUCE_LOG),
            java.util.Set.copyOf(logs.getChoices()));
        ShapelessRecipe shapeless = assertInstanceOf(ShapelessRecipe.class,
            Bukkit.getRecipe(key("theatron:lightning_sword_shapeless")));
        assertInstanceOf(RecipeChoice.MaterialChoice.class, shapeless.getChoiceList().get(0));
        // A content ingredient registers as its carrier material, not an exact stack: the server
        // matches an exact choice on the full component map, which no renamed, damaged or
        // older-revision grant can satisfy. BukkitContentCraftListener restores the identity check.
        RecipeChoice.MaterialChoice custom = assertInstanceOf(
            RecipeChoice.MaterialChoice.class, shapeless.getChoiceList().get(1));
        assertEquals(java.util.List.of(Material.PAPER), custom.getChoices());
        assertInstanceOf(BlastingRecipe.class,
            Bukkit.getRecipe(key("theatron:lightning_sword_cooking")));
        assertInstanceOf(StonecuttingRecipe.class,
            Bukkit.getRecipe(key("theatron:lightning_sword_stonecutting")));

        registry.close();

        for (String recipeKey : plan.recipes().keySet()) {
            assertNull(Bukkit.getRecipe(key(recipeKey)));
        }
    }

    @Test
    void duplicateForeignRecipeIsRefusedAndNeverRemoved() throws Exception {
        ContentPlan source = ContentRuntimeFixture.plan();
        ContentPlan.RecipeDefinition definition = source.recipes().get("theatron:lightning_sword_shapeless");
        ContentPlan plan = new ContentPlan(source.presentationInputHash(), source.items(),
            Map.of(definition.key(), definition));
        NamespacedKey key = key(definition.key());
        ShapelessRecipe foreign = new ShapelessRecipe(key, new ItemStack(Material.STONE));
        foreign.addIngredient(Material.DIRT);
        Bukkit.addRecipe(foreign);
        ContentRecipeRegistry registry = new ContentRecipeRegistry(
            new BukkitContentRecipePlatform(items()));

        IllegalStateException failure = assertThrows(IllegalStateException.class, () -> registry.install(plan));
        registry.close();

        assertEquals("recipe key is already registered: " + key, failure.getMessage());
        org.bukkit.inventory.Recipe registered = Bukkit.getRecipe(key);
        assertNotNull(registered);
        ShapelessRecipe preserved = assertInstanceOf(ShapelessRecipe.class, registered);
        assertEquals(Material.STONE, preserved.getResult().getType());
        Bukkit.removeRecipe(key);
    }

    @Test
    void translatesEveryCookingStationAndExpandedShapelessAmount() throws Exception {
        ContentPlan source = ContentRuntimeFixture.plan();
        String result = "theatron:lightning_sword";
        ContentPlan.MaterialIngredient iron = new ContentPlan.MaterialIngredient("minecraft:iron_ingot", 1);
        Map<String, ContentPlan.RecipeDefinition> recipes = new TreeMap<>();
        recipes.put("theatron:furnace", cooking("theatron:furnace", result,
            ContentPlan.CookingStation.FURNACE, iron));
        recipes.put("theatron:blasting", cooking("theatron:blasting", result,
            ContentPlan.CookingStation.BLASTING, iron));
        recipes.put("theatron:smoking", cooking("theatron:smoking", result,
            ContentPlan.CookingStation.SMOKING, iron));
        recipes.put("theatron:campfire", cooking("theatron:campfire", result,
            ContentPlan.CookingStation.CAMPFIRE, iron));
        recipes.put("theatron:three_sticks", new ContentPlan.ShapelessRecipeDefinition(
            "theatron:three_sticks", result, 1, null,
            java.util.List.of(new ContentPlan.MaterialIngredient("minecraft:stick", 3))));
        ContentPlan plan = new ContentPlan(source.presentationInputHash(), source.items(), recipes);
        ContentRecipeRegistry registry = new ContentRecipeRegistry(
            new BukkitContentRecipePlatform(items()));

        registry.install(plan);

        assertInstanceOf(FurnaceRecipe.class, Bukkit.getRecipe(key("theatron:furnace")));
        assertInstanceOf(BlastingRecipe.class, Bukkit.getRecipe(key("theatron:blasting")));
        assertInstanceOf(SmokingRecipe.class, Bukkit.getRecipe(key("theatron:smoking")));
        assertInstanceOf(CampfireRecipe.class, Bukkit.getRecipe(key("theatron:campfire")));
        ShapelessRecipe expanded = assertInstanceOf(ShapelessRecipe.class,
            Bukkit.getRecipe(key("theatron:three_sticks")));
        assertEquals(3, expanded.getChoiceList().size());

        registry.close();
    }

    @Test
    void passesActivePlanWhenBuildingRecipeItemsWithNativeComponents() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        AtomicReference<ContentPlan> received = new AtomicReference<>();
        ContentItemFactory items = new ContentItemFactory() {
            @Override
            public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
                return new ItemStack(Material.PAPER, amount);
            }

            @Override
            public ItemStack create(ContentPlan actual, ContentPlan.ItemDefinition definition, int amount) {
                received.set(actual);
                return create(definition, amount);
            }

            @Override public String itemKey(ItemStack stack) { return null; }
        };
        ContentRecipeRegistry registry = new ContentRecipeRegistry(new BukkitContentRecipePlatform(items));

        registry.install(plan);

        assertSame(plan, received.get(), "Recipe materialization must use active plan for native components");
        registry.close();
    }

    private static NamespacedKey key(String value) {
        return java.util.Objects.requireNonNull(NamespacedKey.fromString(value));
    }

    private static ContentPlan.CookingRecipeDefinition cooking(
        String key,
        String result,
        ContentPlan.CookingStation station,
        ContentPlan.Ingredient ingredient
    ) {
        return new ContentPlan.CookingRecipeDefinition(key, result, 1, null, station, ingredient, 0.25, 100);
    }

    private static ContentItemFactory items() {
        return new ContentItemFactory() {
            @Override
            public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
                return new ItemStack(Material.PAPER, amount);
            }

            @Override public String itemKey(ItemStack stack) { return null; }
        };
    }
}
