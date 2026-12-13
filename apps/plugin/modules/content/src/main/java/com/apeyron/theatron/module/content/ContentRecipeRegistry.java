package com.apeyron.theatron.module.content;

import org.bukkit.NamespacedKey;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Owns exactly the recipe keys installed for one immutable Content plan. */
final class ContentRecipeRegistry implements AutoCloseable {
    private final RecipePlatform platform;
    private final List<NamespacedKey> installed = new ArrayList<>();
    private boolean closeRequested;
    private boolean closed;

    ContentRecipeRegistry(RecipePlatform platform) {
        this.platform = platform;
    }

    void install(ContentPlan plan) throws Exception {
        if (closed || closeRequested) throw new IllegalStateException("recipe runtime is closed");
        if (!installed.isEmpty()) throw new IllegalStateException("recipes are already installed");
        // Bounded where the mutation happens, not only where the plan was parsed: a plan built by
        // any other route must still refuse activation rather than install a truncated set.
        if (plan.recipes().size() > ContentPlan.MAX_ACTIVE_RECIPES) {
            throw new IllegalStateException("active recipe limit exceeded: "
                + plan.recipes().size() + " > " + ContentPlan.MAX_ACTIVE_RECIPES);
        }
        try {
            for (ContentPlan.RecipeDefinition recipe : plan.recipes().values()) {
                NamespacedKey key = requireKey(recipe.key());
                platform.add(key, recipe, plan);
                installed.add(key);
            }
        } catch (Exception error) {
            try {
                close();
            } catch (Exception compensation) {
                error.addSuppressed(compensation);
            }
            throw error;
        }
    }

    Set<NamespacedKey> installedKeys() {
        return Collections.unmodifiableSet(new LinkedHashSet<>(installed));
    }

    @Override
    public void close() throws Exception {
        if (closed) return;
        closeRequested = true;
        Exception failure = null;
        for (int index = installed.size() - 1; index >= 0; index--) {
            try {
                platform.remove(installed.get(index));
                installed.remove(index);
            } catch (Exception error) {
                if (failure == null) failure = new Exception("recipe cleanup failed");
                failure.addSuppressed(error);
            }
        }
        closed = installed.isEmpty();
        if (failure != null) throw failure;
    }

    private static NamespacedKey requireKey(String value) {
        NamespacedKey key = NamespacedKey.fromString(value);
        if (key == null) throw new IllegalArgumentException("invalid recipe key: " + value);
        return key;
    }

    interface RecipePlatform {
        /** Registers atomically: on return the caller owns the key; on failure no recipe was added. */
        void add(NamespacedKey key, ContentPlan.RecipeDefinition recipe, ContentPlan plan) throws Exception;
        void remove(NamespacedKey key) throws Exception;
    }
}
