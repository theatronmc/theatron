package com.apeyron.theatron.module.content;

import org.bukkit.NamespacedKey;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ContentRecipeRegistryTest {
    @Test
    void ownsEveryInstalledRecipeKeyAndClosesInReverseOrderIdempotently() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentRecipeRegistry runtime = new ContentRecipeRegistry(platform(calls, null));

        runtime.install(ContentRuntimeFixture.plan());

        assertEquals(List.of(
            "add:theatron:lightning_sword_cooking:CookingRecipeDefinition",
            "add:theatron:lightning_sword_shaped:ShapedRecipeDefinition",
            "add:theatron:lightning_sword_shapeless:ShapelessRecipeDefinition",
            "add:theatron:lightning_sword_stonecutting:StonecuttingRecipeDefinition"), calls);
        assertEquals(4, runtime.installedKeys().size());

        runtime.close();
        runtime.close();

        assertEquals(List.of(
            "remove:theatron:lightning_sword_stonecutting",
            "remove:theatron:lightning_sword_shapeless",
            "remove:theatron:lightning_sword_shaped",
            "remove:theatron:lightning_sword_cooking"), calls.subList(4, 8));
        assertEquals(java.util.Set.of(), runtime.installedKeys());
    }

    @Test
    void failedRegistrationRemovesEarlierOwnedKeysButNotTheRefusedKey() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentRecipeRegistry runtime = new ContentRecipeRegistry(
            platform(calls, "theatron:lightning_sword_shapeless"));

        assertThrows(IllegalStateException.class, () -> runtime.install(ContentRuntimeFixture.plan()));

        assertEquals(List.of(
            "add:theatron:lightning_sword_cooking:CookingRecipeDefinition",
            "add:theatron:lightning_sword_shaped:ShapedRecipeDefinition",
            "add:theatron:lightning_sword_shapeless:ShapelessRecipeDefinition",
            "remove:theatron:lightning_sword_shaped",
            "remove:theatron:lightning_sword_cooking"), calls);
    }

    @Test
    void failedCleanupRetainsOwnershipAndCanBeRetried() throws Exception {
        List<String> calls = new ArrayList<>();
        AtomicBoolean firstFailure = new AtomicBoolean(true);
        ContentRecipeRegistry runtime = new ContentRecipeRegistry(new ContentRecipeRegistry.RecipePlatform() {
            @Override
            public void add(NamespacedKey key, ContentPlan.RecipeDefinition recipe, ContentPlan plan) {}

            @Override
            public void remove(NamespacedKey key) {
                calls.add("remove:" + key);
                if (key.toString().equals("theatron:lightning_sword_shapeless")
                    && firstFailure.getAndSet(false)) {
                    throw new IllegalStateException("temporary cleanup failure");
                }
            }
        });
        runtime.install(ContentRuntimeFixture.plan());

        assertThrows(Exception.class, runtime::close);
        assertEquals(java.util.Set.of(NamespacedKey.fromString("theatron:lightning_sword_shapeless")),
            runtime.installedKeys());

        runtime.close();
        runtime.close();

        assertEquals(java.util.Set.of(), runtime.installedKeys());
        assertEquals(2, calls.stream()
            .filter("remove:theatron:lightning_sword_shapeless"::equals)
            .count());
    }

    private static ContentRecipeRegistry.RecipePlatform platform(List<String> calls, String failingKey) {
        return new ContentRecipeRegistry.RecipePlatform() {
            @Override
            public void add(NamespacedKey key, ContentPlan.RecipeDefinition recipe, ContentPlan plan) {
                calls.add("add:" + key + ":" + recipe.getClass().getSimpleName());
                if (key.toString().equals(failingKey)) throw new IllegalStateException("partial recipe add");
            }

            @Override
            public void remove(NamespacedKey key) {
                calls.add("remove:" + key);
            }
        };
    }
}
