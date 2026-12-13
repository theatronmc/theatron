package com.apeyron.theatron.module.content;

import org.bukkit.NamespacedKey;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class OwnedContentDeploymentFactoryTest {
    @Test
    void appliesRecipesBeforeMechanicsAndClosesBothInReverseOwnershipOrder() throws Exception {
        List<String> calls = new ArrayList<>();
        OwnedContentDeploymentFactory factory = factory(calls, false, false);

        ContentDeployment deployment = factory.prepare(ContentRuntimeFixture.plan());
        deployment.apply();
        deployment.close();
        deployment.close();

        assertEquals(List.of(
            "recipe:add:theatron:lightning_sword_cooking",
            "recipe:add:theatron:lightning_sword_shaped",
            "recipe:add:theatron:lightning_sword_shapeless",
            "recipe:add:theatron:lightning_sword_stonecutting",
            "mechanic:apply:theatron:recipes",
            "mechanic:close:theatron:recipes",
            "recipe:remove:theatron:lightning_sword_stonecutting",
            "recipe:remove:theatron:lightning_sword_shapeless",
            "recipe:remove:theatron:lightning_sword_shaped",
            "recipe:remove:theatron:lightning_sword_cooking"), calls);
    }

    @Test
    void mechanicFailureLeavesRecipeOwnershipAvailableForCoordinatorCompensation() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentDeployment deployment = factory(calls, true, false).prepare(ContentRuntimeFixture.plan());

        assertThrows(IllegalStateException.class, deployment::apply);
        deployment.close();

        assertEquals(4, calls.stream().filter(call -> call.startsWith("recipe:remove:")).count());
    }

    @Test
    void cleanupContinuesAcrossMechanicAndRecipeFailures() throws Exception {
        List<String> calls = new ArrayList<>();
        ContentDeployment deployment = factory(calls, false, true).prepare(ContentRuntimeFixture.plan());
        deployment.apply();

        Exception failure = assertThrows(Exception.class, deployment::close);

        assertEquals("content mechanic cleanup failed", failure.getMessage());
        assertEquals(2, failure.getSuppressed().length);
        assertEquals(4, calls.stream().filter(call -> call.startsWith("recipe:remove:")).count());
    }

    private static OwnedContentDeploymentFactory factory(
        List<String> calls,
        boolean failMechanicApply,
        boolean failCleanup
    ) {
        ContentRecipeRegistry.RecipePlatform recipes = new ContentRecipeRegistry.RecipePlatform() {
            @Override
            public void add(NamespacedKey key, ContentPlan.RecipeDefinition recipe, ContentPlan plan) {
                calls.add("recipe:add:" + key);
            }

            @Override
            public void remove(NamespacedKey key) {
                calls.add("recipe:remove:" + key);
                if (failCleanup && key.toString().endsWith("stonecutting")) {
                    throw new IllegalStateException("recipe cleanup failed");
                }
            }
        };
        ContentMechanicRegistry.MechanicPlatform mechanics = (id, plan) ->
            new ContentMechanicRegistry.PreparedMechanicHandler() {
                @Override
                public void apply() {
                    calls.add("mechanic:apply:" + id);
                    if (failMechanicApply && id.equals(ContentMechanicRegistry.RECIPES)) {
                        throw new IllegalStateException("mechanic apply failed");
                    }
                }

                @Override
                public void close() {
                    calls.add("mechanic:close:" + id);
                    if (failCleanup && id.equals(ContentMechanicRegistry.RECIPES)) {
                        throw new IllegalStateException("mechanic cleanup failed");
                    }
                }
            };
        return new OwnedContentDeploymentFactory(
            recipes,
            new ContentMechanicRegistry(ContentMechanicRegistry.standardHandlers(mechanics)));
    }
}
