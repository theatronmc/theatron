package com.apeyron.theatron.module.content;

import org.bukkit.Keyed;
import org.bukkit.NamespacedKey;
import org.bukkit.inventory.BlastingRecipe;
import org.bukkit.inventory.CampfireRecipe;
import org.bukkit.inventory.CookingRecipe;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.Recipe;
import org.bukkit.inventory.SmokingRecipe;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.IntFunction;

/**
 * The identity and policy rules every recipe route applies, held once. The bench, the Crafter, the
 * four cooking stations, the stonecutter and automatic smelting all ask these questions of one plan;
 * only the route decides what to do with the answer.
 */
final class ContentRecipeRules {
    /** Every recipe we register lives here; one in it that the plan does not name is retired. */
    static final String OWN_NAMESPACE = "theatron";

    private final ContentPlan plan;
    private final ContentItemFactory items;
    private final Map<String, ContentPlan.RecipeDefinition> owned;

    ContentRecipeRules(ContentPlan plan, ContentItemFactory items) {
        this.plan = Objects.requireNonNull(plan, "content plan");
        this.items = Objects.requireNonNull(items, "content item factory");
        this.owned = plan.recipes();
    }

    /** The resolver's answer for one input at one kind of station. */
    sealed interface Cooking permits Cooking.Cooks, Cooking.Refused, Cooking.None {
        Cooking NONE = new None();

        /**
         * {@code recipe} applies and may run: each input unit yields {@code amount} of what {@code mint}
         * makes. Minted rather than copied, because the item factory issues every stack of one of our
         * items with an instance of its own.
         */
        record Cooks(String recipe, int amount, IntFunction<ItemStack> mint) implements Cooking {
            /** One input unit's yield, as a fresh stack. */
            ItemStack result() {
                return mint.apply(amount);
            }
        }

        /** {@code recipe} is the one that applies to the input and a rule refuses it: nothing cooks. */
        record Refused(String recipe) implements Cooking {}

        /** No recipe of that station applies to the input. */
        record None() implements Cooking {}
    }

    /**
     * The one input-to-result cooking resolver. The four stations
     * ({@link BukkitContentCraftListener#onCook}) and automatic smelting ({@link #cooked}) both take
     * their answer from here, so they cannot disagree about whether an input cooks or what it yields.
     *
     * <p>Precedence, pinned here and nowhere else:
     * <ol>
     *   <li>our cooking recipes for {@code station}, in the plan's key order;</li>
     *   <li>then the server's cooking recipes for {@code station}, in the order {@code serverRecipes}
     *       yields them. Our namespace is skipped there: the plan's own recipes were decided in the first
     *       step, and anything else in it is a retired registration, not a recipe of this plan.</li>
     * </ol>
     * The first recipe whose ingredient takes the input is the one that applies: ours by declared
     * identity ({@link #satisfies}), the server's by its own choice. When a rule refuses that recipe the
     * answer is {@link Cooking.Refused} and no later recipe is tried, as a furnace runs the recipe it
     * found or nothing. So a gated recipe of ours for raw gold keeps raw gold from becoming a gold ingot.
     *
     * <p>The rules. An item whose contents live outside the stack never cooks. A gated recipe never
     * runs, because cooking has no actor: no station has a player, and smelting does not lend the
     * miner's permissions to a cook a furnace would refuse. A crafting permission is authorization for a
     * player at a bench; generalizing it to an unattended furnace would grant progression to whoever can
     * feed a hopper. A server recipe takes one of our items only when the item's own policy allows
     * vanilla recipes.
     */
    Cooking cooking(ContentPlan.CookingStation station, ItemStack input, Iterable<? extends Recipe> serverRecipes) {
        Objects.requireNonNull(station, "cooking station");
        if (input == null || input.getType().isAir()) return Cooking.NONE;
        String itemKey = items.itemKey(input);
        boolean protectedState = plan.item(itemKey).map(ContentPlan.ItemDefinition::holdsProtectedState).orElse(false);
        for (ContentPlan.RecipeDefinition definition : owned.values()) {
            if (!(definition instanceof ContentPlan.CookingRecipeDefinition cooking)
                || cooking.station() != station
                || !satisfies(cooking.ingredient(), input)) continue;
            if (protectedState || cooking.permission() != null) return new Cooking.Refused(cooking.key());
            ContentPlan.ItemDefinition result = plan.items().get(cooking.resultItemKey());
            return new Cooking.Cooks(cooking.key(), cooking.resultAmount(), amount -> items.create(plan, result, amount));
        }
        for (Recipe recipe : serverRecipes) {
            if (!(recipe instanceof CookingRecipe<?> cooking)
                || station(cooking) != station
                || OWN_NAMESPACE.equals(cooking.getKey().getNamespace())
                || !cooking.getInputChoice().test(input)) continue;
            String key = cooking.getKey().toString();
            if (protectedState || !mayServeAsVanilla(itemKey)) return new Cooking.Refused(key);
            ItemStack result = cooking.getResult();
            return new Cooking.Cooks(key, result.getAmount(), amount -> {
                ItemStack stack = result.clone();
                stack.setAmount(amount);
                return stack;
            });
        }
        return Cooking.NONE;
    }

    /**
     * What a smelting tool turns {@code input} into: a furnace's answer from {@link #cooking}. The whole
     * stack is converted, each unit yielding the recipe's result amount, in stacks the result can hold.
     * Empty when nothing cooks it, a refused recipe included; the caller must never cook the result again.
     */
    List<ItemStack> cooked(ItemStack input, Iterable<? extends Recipe> serverRecipes) {
        if (!(cooking(ContentPlan.CookingStation.FURNACE, input, serverRecipes) instanceof Cooking.Cooks cooks)) {
            return List.of();
        }
        return stacks(cooks.mint(), (long) cooks.amount() * input.getAmount(), cooks.result().getMaxStackSize());
    }

    /** The station a cooking recipe runs at, by its type; null for anything else. */
    static ContentPlan.CookingStation station(Recipe recipe) {
        return switch (recipe) {
            case FurnaceRecipe furnace -> ContentPlan.CookingStation.FURNACE;
            case BlastingRecipe blasting -> ContentPlan.CookingStation.BLASTING;
            case SmokingRecipe smoking -> ContentPlan.CookingStation.SMOKING;
            case CampfireRecipe campfire -> ContentPlan.CookingStation.CAMPFIRE;
            case null, default -> null;
        };
    }

    /**
     * Our namespace but absent from the plan these rules hold: the deployment that registered it
     * is gone, so a grid prepared under it must not commit under this one. Shift-click reaches the
     * same check, which is what sprint 80 means by verifying generation again at consumption.
     */
    boolean isRetiredOwnedRecipe(Recipe recipe) {
        if (!(recipe instanceof Keyed keyed)) return false;
        NamespacedKey key = keyed.getKey();
        return key != null
            && OWN_NAMESPACE.equals(key.getNamespace())
            && !owned.containsKey(key.toString());
    }

    ContentPlan.RecipeDefinition ownedDefinition(Recipe recipe) {
        if (!(recipe instanceof Keyed keyed)) return null;
        NamespacedKey key = keyed.getKey();
        return key == null ? null : owned.get(key.toString());
    }

    boolean satisfies(ContentPlan.Ingredient ingredient, ItemStack stack) {
        if (ingredient == null) return true;
        String itemKey = items.itemKey(stack);
        if (ingredient instanceof ContentPlan.ContentIngredient content) {
            // Identity only. Display text never participates, so a rename keeps the stack valid and a
            // vanilla item renamed to look like ours never becomes valid.
            return content.contentKey().equals(itemKey);
        }
        if (!mayServeAsVanilla(itemKey)) return false;
        String material = materialKey(stack);
        if (ingredient instanceof ContentPlan.MaterialIngredient vanilla) {
            return vanilla.material().equals(material);
        }
        if (ingredient instanceof ContentPlan.TagIngredient tag) {
            return tag.resolvedMaterials().contains(material);
        }
        return false;
    }

    /**
     * Applies to owned and unowned recipes alike: a Creator who denied the transformation, or an item
     * whose contents live outside the stack, must not be consumed by it at all.
     */
    boolean isProtectedFrom(ContentPlan.VanillaTransformation transformation, String itemKey) {
        ContentPlan.ItemDefinition definition = plan.item(itemKey).orElse(null);
        if (definition == null) return false;
        if (definition.holdsProtectedState()) return true;
        return definition.capability(ContentPlan.VanillaPolicyCapability.class)
            .map(policy -> policy.denies(transformation))
            .orElse(false);
    }

    /** A vanilla stack always may; one of ours only when its own policy allows vanilla recipes. */
    boolean mayServeAsVanilla(String itemKey) {
        return itemKey == null || plan.capability(itemKey, ContentPlan.VanillaPolicyCapability.class)
            .map(ContentPlan.VanillaPolicyCapability::allowInVanillaRecipes)
            .orElse(false);
    }

    private static List<ItemStack> stacks(IntFunction<ItemStack> create, long total, int maximum) {
        List<ItemStack> stacks = new ArrayList<>();
        for (long remaining = total; remaining > 0; ) {
            int amount = (int) Math.min(remaining, Math.max(1, maximum));
            stacks.add(create.apply(amount));
            remaining -= amount;
        }
        return List.copyOf(stacks);
    }

    private static String materialKey(ItemStack stack) {
        return stack == null ? null : stack.getType().getKey().toString();
    }
}
