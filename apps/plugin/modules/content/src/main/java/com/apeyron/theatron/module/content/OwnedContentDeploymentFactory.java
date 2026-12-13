package com.apeyron.theatron.module.content;

import java.util.Objects;

/** Builds one deployment that owns every recipe and mechanic registration for a Content plan. */
final class OwnedContentDeploymentFactory implements ContentDeploymentFactory {
    private final ContentRecipeRegistry.RecipePlatform recipes;
    private final ContentMechanicRegistry mechanics;

    OwnedContentDeploymentFactory(
        ContentRecipeRegistry.RecipePlatform recipes,
        ContentMechanicRegistry mechanics
    ) {
        this.recipes = Objects.requireNonNull(recipes, "content recipe platform");
        this.mechanics = Objects.requireNonNull(mechanics, "content mechanic registry");
    }

    @Override
    public ContentDeployment prepare(ContentPlan plan) throws Exception {
        ContentRecipeRegistry preparedRecipes = new ContentRecipeRegistry(recipes);
        ContentMechanicRegistry.PreparedContentMechanics preparedMechanics = mechanics.prepare(plan);
        return new ContentDeployment() {
            @Override public ContentPlan plan() { return plan; }

            @Override
            public void apply() throws Exception {
                preparedRecipes.install(plan);
                preparedMechanics.apply();
            }

            @Override
            public void close() throws Exception {
                Exception failure = null;
                try {
                    preparedMechanics.close();
                } catch (Exception mechanicsFailure) {
                    failure = mechanicsFailure;
                }
                try {
                    preparedRecipes.close();
                } catch (Exception recipeFailure) {
                    if (failure == null) failure = recipeFailure;
                    else failure.addSuppressed(recipeFailure);
                }
                if (failure != null) throw failure;
            }
        };
    }
}
