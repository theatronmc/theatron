package com.apeyron.theatron.module.content;

import io.papermc.paper.event.player.PlayerStonecutterRecipeSelectEvent;
import org.bukkit.Bukkit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockCookEvent;
import org.bukkit.event.block.CrafterCraftEvent;
import org.bukkit.event.inventory.CraftItemEvent;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.PrepareItemCraftEvent;
import org.bukkit.inventory.CookingRecipe;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.Recipe;
import org.bukkit.inventory.StonecuttingRecipe;
import org.bukkit.inventory.view.StonecutterView;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;

/**
 * Narrows the native crafting preview to the identity the recipe actually declared.
 *
 * <p>A custom ingredient is registered as a carrier {@code MaterialChoice} rather than an
 * {@code ExactChoice}, because the server converts an exact choice into a component-hash lookup that
 * no granted stack can satisfy once it has been renamed, damaged, or issued under an earlier plan
 * revision. The wide choice makes the preview appear; this listener is what makes it correct, by
 * reading the Resource Key out of persistent data and clearing a result whose inputs do not match.
 *
 * <p>Clearing the result rather than cancelling the event keeps the refusal invisible in exactly the
 * way vanilla refuses an unmatched grid.
 *
 * <p>The wide choice reaches every native station that can run the recipe, not only the bench, so
 * the Crafter, the four cooking stations and the stonecutter each get the same check here. A station
 * left out would hand the custom output to a plain vanilla stack of the carrier material.
 */
final class BukkitContentCraftListener implements Listener {
    /** Raw slot of the stonecutter's output; slot 0 is its input. */
    private static final int STONECUTTER_RESULT_SLOT = 1;

    private final ContentItemFactory items;
    private final ContentRecipeRules rules;
    private final Iterable<Recipe> serverRecipes;

    BukkitContentCraftListener(ContentPlan plan, ContentItemFactory items) {
        this(plan, items, Bukkit::recipeIterator);
    }

    BukkitContentCraftListener(ContentPlan plan, ContentItemFactory items, Iterable<Recipe> serverRecipes) {
        this.items = Objects.requireNonNull(items, "content item factory");
        this.rules = new ContentRecipeRules(plan, items);
        this.serverRecipes = Objects.requireNonNull(serverRecipes, "server recipes");
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onPrepareCraft(PrepareItemCraftEvent event) {
        Recipe recipe = event.getRecipe();
        if (recipe == null) return;
        if (!accepts(recipe, event.getInventory().getMatrix(), viewer(event.getViewers()))) {
            event.getInventory().setResult(null);
        }
    }

    /**
     * Re-decided at the moment the craft is taken, not only when it was previewed. Shift-click also
     * arrives here, so a grid prepared under one deployment cannot be committed under the next: this
     * listener only ever holds its own plan, so a recipe it does not own is by definition retired or
     * foreign.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onCraft(CraftItemEvent event) {
        Recipe recipe = event.getRecipe();
        if (recipe == null) return;
        if (rules.isRetiredOwnedRecipe(recipe)) {
            event.setCancelled(true);
            return;
        }
        if (!accepts(recipe, event.getInventory().getMatrix(), event.getWhoClicked())) {
            event.setCancelled(true);
        }
    }

    /**
     * The native Crafter never completes one of our recipes, live or retired. It has no player actor,
     * and custom crafting through it stays refused until it is qualified on its own — a recorded
     * product limitation, not a fallback. A vanilla recipe it runs is held to the same substitution
     * and protection rules as a bench.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onCrafterCraft(CrafterCraftEvent event) {
        Recipe recipe = event.getRecipe();
        if (rules.ownedDefinition(recipe) != null || rules.isRetiredOwnedRecipe(recipe)) {
            event.setCancelled(true);
            return;
        }
        ItemStack[] matrix = event.getBlock().getState(false) instanceof org.bukkit.block.Crafter crafter
            ? crafter.getInventory().getContents()
            : null;
        if (!accepts(recipe, matrix, null)) event.setCancelled(true);
    }

    /**
     * Every cooking station, exactly once. A campfire fires {@link BlockCookEvent} itself; furnaces,
     * blast furnaces and smokers fire {@code FurnaceSmeltEvent}, which declares no handler list of its
     * own and is therefore dispatched to this handler. A second one on the subclass would see every
     * furnace cook twice.
     *
     * <p>Paper runs the cook with the recipe its own matcher chose, but whether it may and what it yields
     * is {@link ContentRecipeRules#cooking}'s answer, the resolver automatic smelting uses too. Refused or
     * nothing applies: the cook is cancelled and the input stays. Another recipe applies: the cook yields
     * that recipe's result. Paper's own choice applies: its result is left alone, together with any change
     * an earlier listener made to it.
     *
     * <p>The server's recipes only matter when none of ours applies. When Paper chose one of the server's,
     * that is the server's own first match for this input at this station, so it is the only candidate
     * handed over; scanning every server recipe would be the price of every vanilla cook on the server.
     * They are scanned only when Paper chose one of ours, which the resolver may not accept: the carrier
     * material without the item's identity.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onCook(BlockCookEvent event) {
        CookingRecipe<?> chosen = event.getRecipe();
        ContentPlan.CookingStation station = ContentRecipeRules.station(chosen);
        // Paper names the recipe of every cook it raises; one raised without it cannot be resolved.
        if (station == null) {
            event.setCancelled(true);
            return;
        }
        Iterable<? extends Recipe> candidates = ContentRecipeRules.OWN_NAMESPACE.equals(chosen.getKey().getNamespace())
            ? serverRecipes
            : List.of(chosen);
        if (!(rules.cooking(station, event.getSource(), candidates) instanceof ContentRecipeRules.Cooking.Cooks cooks)) {
            event.setCancelled(true);
            return;
        }
        if (!cooks.recipe().equals(chosen.getKey().toString())) event.setResult(cooks.result());
    }

    /**
     * Refused at selection so the result a player is shown is one they can take. Selection alone is
     * not the enforcement point; see {@link #onStonecutterTake}.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onStonecutterSelect(PlayerStonecutterRecipeSelectEvent event) {
        if (!stonecutterAccepts(event.getStonecuttingRecipe(),
                event.getStonecutterInventory().getInputItem(), event.getPlayer())) {
            event.setCancelled(true);
        }
    }

    /**
     * Re-decided when the result is taken, shift-click and number keys included. Vanilla keeps the
     * selected recipe when the input changes but its material does not, so a stand-in swapped onto
     * the input after a valid selection is only caught here.
     */
    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onStonecutterTake(InventoryClickEvent event) {
        if (!(event.getView() instanceof StonecutterView view)) return;
        if (event.getRawSlot() != STONECUTTER_RESULT_SLOT) return;
        List<StonecuttingRecipe> recipes = view.getRecipes();
        int selected = view.getSelectedRecipeIndex();
        if (selected < 0 || selected >= recipes.size()) return;
        if (!stonecutterAccepts(recipes.get(selected), view.getTopInventory().getInputItem(),
                event.getWhoClicked())) {
            event.setCancelled(true);
        }
    }

    /** The whole decision, separated from the event so it can be exercised with real stacks. */
    boolean accepts(Recipe recipe, ItemStack[] matrix, org.bukkit.entity.HumanEntity actor) {
        ContentPlan.RecipeDefinition definition = rules.ownedDefinition(recipe);
        List<ItemStack> present = presentStacks(matrix);
        for (ItemStack stack : present) {
            if (rules.isProtectedFrom(ContentPlan.VanillaTransformation.CRAFTING, items.itemKey(stack))) return false;
        }
        if (definition == null) return noCustomStackIsSubstitutedIntoAnUnownedRecipe(present);
        if (!isAuthorized(definition, actor)) return false;
        if (definition instanceof ContentPlan.ShapedRecipeDefinition shaped) return matchesShape(shaped, matrix);
        if (definition instanceof ContentPlan.ShapelessRecipeDefinition shapeless) {
            return matchesShapeless(expanded(shapeless), present);
        }
        // A cooking or stonecutting key never belongs in a crafting grid.
        return false;
    }

    /**
     * The stonecutter decision. It is also where the item's own stonecutting denial and the
     * protected-state rule are enforced, for any recipe the cutter offers, as crafting does.
     */
    boolean stonecutterAccepts(Recipe recipe, ItemStack input, org.bukkit.entity.HumanEntity actor) {
        if (rules.isRetiredOwnedRecipe(recipe)) return false;
        String itemKey = items.itemKey(input);
        if (rules.isProtectedFrom(ContentPlan.VanillaTransformation.STONECUTTING, itemKey)) return false;
        ContentPlan.RecipeDefinition definition = rules.ownedDefinition(recipe);
        if (definition == null) return rules.mayServeAsVanilla(itemKey);
        if (!isAuthorized(definition, actor)) return false;
        return definition instanceof ContentPlan.StonecuttingRecipeDefinition cutting
            && rules.satisfies(cutting.ingredient(), input);
    }

    /**
     * A gated recipe needs a real player actor. The native Crafter and any other non-player source
     * therefore cannot reach one; that refusal is a recorded product limitation, not a fallback.
     */
    private boolean isAuthorized(ContentPlan.RecipeDefinition definition, org.bukkit.entity.HumanEntity actor) {
        if (definition.permission() == null) return true;
        if (!(actor instanceof org.bukkit.entity.Player player)) return false;
        return player.hasPermission(definition.permission());
    }

    private static org.bukkit.entity.HumanEntity viewer(List<org.bukkit.entity.HumanEntity> viewers) {
        return viewers == null || viewers.isEmpty() ? null : viewers.getFirst();
    }

    /**
     * A recipe we do not own may still be handed one of our items on its carrier material. That only
     * counts as a vanilla ingredient when the item's own policy allows it; the default denies.
     */
    private boolean noCustomStackIsSubstitutedIntoAnUnownedRecipe(List<ItemStack> present) {
        for (ItemStack stack : present) {
            if (!rules.mayServeAsVanilla(items.itemKey(stack))) return false;
        }
        return true;
    }

    /**
     * Positional, as the server's own matcher is: the occupied bounding box must be exactly the
     * pattern, read as authored or mirrored left to right. Patterns arrive border-trimmed from
     * projection, so the box is compared directly rather than searched for an offset.
     */
    private boolean matchesShape(ContentPlan.ShapedRecipeDefinition shaped, ItemStack[] matrix) {
        int grid = gridWidth(matrix);
        if (grid == 0) return false;
        int top = grid;
        int left = grid;
        int bottom = -1;
        int right = -1;
        for (int index = 0; index < matrix.length; index++) {
            if (isEmpty(matrix[index])) continue;
            top = Math.min(top, index / grid);
            bottom = Math.max(bottom, index / grid);
            left = Math.min(left, index % grid);
            right = Math.max(right, index % grid);
        }
        int width = shaped.shape().stream().mapToInt(String::length).max().orElse(0);
        if (bottom < 0 || bottom - top + 1 != shaped.shape().size() || right - left + 1 != width) return false;
        return matchesAt(shaped, matrix, grid, top, left, width, false)
            || matchesAt(shaped, matrix, grid, top, left, width, true);
    }

    private boolean matchesAt(
        ContentPlan.ShapedRecipeDefinition shaped,
        ItemStack[] matrix,
        int grid,
        int top,
        int left,
        int width,
        boolean mirrored
    ) {
        for (int row = 0; row < shaped.shape().size(); row++) {
            String pattern = shaped.shape().get(row);
            for (int column = 0; column < width; column++) {
                int source = mirrored ? width - 1 - column : column;
                char symbol = source < pattern.length() ? pattern.charAt(source) : ' ';
                ContentPlan.Ingredient ingredient = symbol == ' ' ? null : shaped.ingredients().get(symbol);
                ItemStack stack = matrix[(top + row) * grid + left + column];
                if (ingredient == null ? !isEmpty(stack) : !rules.satisfies(ingredient, stack)) return false;
            }
        }
        return true;
    }

    /**
     * Every ingredient paired with a stack of its own. First-fit can hand a stack to the wrong one of
     * two overlapping ingredients and then fail a grid that has a valid pairing, so this looks for a
     * perfect matching by augmenting paths; nine slots keep that trivially small.
     */
    private boolean matchesShapeless(List<ContentPlan.Ingredient> required, List<ItemStack> present) {
        if (required.size() != present.size()) return false;
        boolean[][] fits = new boolean[required.size()][present.size()];
        for (int ingredient = 0; ingredient < required.size(); ingredient++) {
            for (int stack = 0; stack < present.size(); stack++) {
                fits[ingredient][stack] = rules.satisfies(required.get(ingredient), present.get(stack));
            }
        }
        int[] holder = new int[present.size()];
        Arrays.fill(holder, -1);
        for (int ingredient = 0; ingredient < required.size(); ingredient++) {
            if (!assign(ingredient, fits, holder, new boolean[present.size()])) return false;
        }
        return true;
    }

    private static boolean assign(int ingredient, boolean[][] fits, int[] holder, boolean[] visited) {
        for (int stack = 0; stack < holder.length; stack++) {
            if (!fits[ingredient][stack] || visited[stack]) continue;
            visited[stack] = true;
            if (holder[stack] < 0 || assign(holder[stack], fits, holder, visited)) {
                holder[stack] = ingredient;
                return true;
            }
        }
        return false;
    }

    private static List<ContentPlan.Ingredient> expanded(ContentPlan.ShapelessRecipeDefinition shapeless) {
        List<ContentPlan.Ingredient> required = new ArrayList<>();
        for (ContentPlan.Ingredient ingredient : shapeless.ingredients()) {
            for (int index = 0; index < ingredient.amount(); index++) required.add(ingredient);
        }
        return required;
    }

    /** The bench grid is 3×3 and the inventory grid 2×2; anything else is not a crafting matrix. */
    private static int gridWidth(ItemStack[] matrix) {
        if (matrix == null) return 0;
        return switch (matrix.length) {
            case 4 -> 2;
            case 9 -> 3;
            default -> 0;
        };
    }

    private static List<ItemStack> presentStacks(ItemStack[] matrix) {
        List<ItemStack> present = new ArrayList<>();
        if (matrix == null) return present;
        for (ItemStack stack : matrix) {
            if (!isEmpty(stack)) present.add(stack);
        }
        return present;
    }

    private static boolean isEmpty(ItemStack stack) {
        return stack == null || stack.getType().isAir();
    }
}
