package com.apeyron.theatron.module.content;

import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.ShapelessRecipe;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Recipes through a real deployment transition against a real Bukkit registry. The existing
 * deployment tests use stub deployments and the signed-launch cutover fixture publishes an empty
 * recipe array, so ownership across activation, replacement and retirement was previously believed
 * rather than observed.
 */
final class ContentRecipeDeploymentLifecycleTest {
    private static final NamespacedKey FOREIGN = NamespacedKey.fromString("otherplugin:artisan_bread");

    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @AfterEach void clearRegistry() {
        Bukkit.removeRecipe(FOREIGN);
        for (String key : List.of(
            "theatron:lightning_sword_shaped", "theatron:lightning_sword_shapeless",
            "theatron:lightning_sword_cooking", "theatron:lightning_sword_stonecutting")) {
            Bukkit.removeRecipe(java.util.Objects.requireNonNull(NamespacedKey.fromString(key)));
        }
    }

    @Test
    void replacementRemovesRetiredKeysReAddsThemLaterAndNeverTouchesAForeignRecipe() throws Exception {
        registerForeignRecipe();
        ContentPlan full = ContentRuntimeFixture.plan();
        String retired = "theatron:lightning_sword_stonecutting";
        AtomicReference<ContentPlan> published = new AtomicReference<>();
        ContentDeploymentRuntime runtime = runtime(published);

        activate(runtime, full);
        assertNotNull(Bukkit.getRecipe(key(retired)), "the full plan registers every owned key");

        activate(runtime, without(full, retired));
        assertNull(Bukkit.getRecipe(key(retired)), "a published removal must unregister the key");
        assertNotNull(Bukkit.getRecipe(key("theatron:lightning_sword_shaped")),
            "keys the new plan still owns stay registered");
        assertForeignRecipeIntact();

        activate(runtime, full);
        assertNotNull(Bukkit.getRecipe(key(retired)), "re-publishing a removed key succeeds");
        assertEquals(full.recipes().keySet(), published.get().recipes().keySet());

        runtime.close();
        for (String owned : full.recipes().keySet()) {
            assertNull(Bukkit.getRecipe(key(owned)), "retirement unregisters every owned key");
        }
        assertForeignRecipeIntact();
    }

    @Test
    void aPlanExceedingTheActiveLimitIsRefusedWhereRegistrationHappens() throws Exception {
        ContentPlan source = ContentRuntimeFixture.plan();
        ContentPlan.RecipeDefinition template = source.recipes().values().iterator().next();
        Map<String, ContentPlan.RecipeDefinition> oversized = new LinkedHashMap<>();
        for (int index = 0; index <= ContentPlan.MAX_ACTIVE_RECIPES; index++) {
            String key = "theatron:generated_" + index;
            oversized.put(key, new ContentPlan.StonecuttingRecipeDefinition(
                key, template.resultItemKey(), 1, null,
                new ContentPlan.MaterialIngredient("minecraft:stone", 1)));
        }
        // Built directly rather than through the parser: the parse-time cap is not the subject here,
        // the boundary that actually mutates Bukkit is.
        ContentPlan plan = new ContentPlan(
            source.presentationInputHash(), source.items(), oversized);
        ContentRecipeRegistry registry = new ContentRecipeRegistry(
            new BukkitContentRecipePlatform(items()));

        IllegalStateException refused = assertThrows(IllegalStateException.class,
            () -> registry.install(plan));
        assertEquals("active recipe limit exceeded: 129 > 128", refused.getMessage());
        assertTrue(registry.installedKeys().isEmpty(), "a refused plan installs nothing at all");
        for (String key : oversized.keySet()) {
            assertNull(Bukkit.getRecipe(java.util.Objects.requireNonNull(NamespacedKey.fromString(key))),
                "no truncated set reaches the server");
        }
    }

    @Test
    void aForeignKeyCollisionAbortsActivationAndLeavesTheServerAsItWas() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        String contested = "theatron:lightning_sword_shaped";
        Bukkit.addRecipe(new ShapelessRecipe(key(contested), new ItemStack(Material.STONE))
            .addIngredient(Material.STONE));
        AtomicReference<ContentPlan> published = new AtomicReference<>();
        ContentDeploymentRuntime runtime = runtime(published);

        assertThrows(Exception.class, () -> activate(runtime, plan));

        assertNull(published.get(), "a refused activation publishes no plan");
        assertNull(runtime.activePlan(), "and leaves no active deployment behind");
        assertEquals(Material.STONE,
            java.util.Objects.requireNonNull(Bukkit.getRecipe(key(contested))).getResult().getType(),
            "the contested key still belongs to whoever held it");
        for (String owned : plan.recipes().keySet()) {
            if (owned.equals(contested)) continue;
            assertNull(Bukkit.getRecipe(key(owned)), "every key installed before the clash is removed");
        }
        Bukkit.removeRecipe(key(contested));
    }

    private static void activate(ContentDeploymentRuntime runtime, ContentPlan plan) throws Exception {
        ContentDeploymentRuntime.PreparedTransition transition = runtime.prepare(plan);
        transition.apply();
        transition.publish();
    }

    private static ContentDeploymentRuntime runtime(AtomicReference<ContentPlan> published) {
        List<String> ignored = new ArrayList<>();
        ContentMechanicRegistry.MechanicPlatform mechanics = (id, ignoredPlan) ->
            new ContentMechanicRegistry.PreparedMechanicHandler() {
                @Override public void apply() { ignored.add("apply:" + id); }
                @Override public void close() { ignored.add("close:" + id); }
            };
        return new ContentDeploymentRuntime(
            new OwnedContentDeploymentFactory(
                new BukkitContentRecipePlatform(items()),
                new ContentMechanicRegistry(ContentMechanicRegistry.standardHandlers(mechanics))),
            published::set);
    }

    private static ContentPlan without(ContentPlan plan, String recipeKey) {
        Map<String, ContentPlan.RecipeDefinition> remaining = new LinkedHashMap<>(plan.recipes());
        assertNotNull(remaining.remove(recipeKey), "the fixture must actually own that recipe");
        return new ContentPlan(plan.acquiredDeploymentId(), plan.presentationInputHash(),
            plan.items(), remaining, plan.interactionPrograms());
    }

    private static void registerForeignRecipe() {
        Bukkit.addRecipe(new ShapelessRecipe(FOREIGN, new ItemStack(Material.BREAD))
            .addIngredient(Material.WHEAT));
    }

    private static void assertForeignRecipeIntact() {
        assertEquals(Material.BREAD,
            java.util.Objects.requireNonNull(Bukkit.getRecipe(FOREIGN)).getResult().getType(),
            "another plugin's recipe survives our activation, replacement and retirement");
    }

    private static NamespacedKey key(String value) {
        return java.util.Objects.requireNonNull(NamespacedKey.fromString(value));
    }

    private static ContentItemFactory items() {
        return new ContentItemFactory() {
            @Override public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
                return new ItemStack(Material.PAPER, amount);
            }
            @Override public String itemKey(ItemStack stack) { return null; }
        };
    }
}
