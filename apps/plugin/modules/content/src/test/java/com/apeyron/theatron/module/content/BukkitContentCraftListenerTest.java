package com.apeyron.theatron.module.content;

import io.papermc.paper.event.player.PlayerStonecutterRecipeSelectEvent;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.Block;
import org.bukkit.event.EventHandler;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.BlockCookEvent;
import org.bukkit.event.block.CrafterCraftEvent;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.FurnaceSmeltEvent;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryType;
import org.bukkit.inventory.BlastingRecipe;
import org.bukkit.inventory.CampfireRecipe;
import org.bukkit.inventory.CookingRecipe;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.Recipe;
import org.bukkit.inventory.ShapelessRecipe;
import org.bukkit.inventory.SmokingRecipe;
import org.bukkit.inventory.StonecutterInventory;
import org.bukkit.inventory.StonecuttingRecipe;
import org.bukkit.inventory.view.StonecutterView;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockito.Mockito;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Identity matching against stacks produced by the real item factory.
 *
 * <p>Boundary this suite cannot cross: the server converts a registered choice into an NMS
 * {@code Ingredient} that matches on a component hash, while MockBukkit only ever exposes the Bukkit
 * comparator. So these cases prove the owned narrowing decision, not the native preview itself —
 * that remains a live-Paper obligation.
 */
final class BukkitContentCraftListenerTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void acceptsARealGrantedStackAndStillAcceptsItAfterARename() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        Recipe recipe = ownedShapeless(plan);

        ItemStack granted = factory.create(plan, sword(plan), 1);
        assertTrue(listener.accepts(recipe, matrix(new ItemStack(Material.PAPER), granted), null),
            "a stack from the real factory satisfies the content ingredient");

        ItemStack renamed = granted.clone();
        var meta = renamed.getItemMeta();
        meta.displayName(net.kyori.adventure.text.Component.text("Spada di Gabriele"));
        renamed.setItemMeta(meta);
        // sprint 80: name and lore changes do not change identity.
        assertTrue(listener.accepts(recipe, matrix(new ItemStack(Material.PAPER), renamed), null),
            "renaming a granted stack must not cost it its identity");
    }

    @Test
    void refusesAVanillaImpostorOnTheSameCarrierMaterial() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        Recipe recipe = ownedShapeless(plan);

        // The carrier is paper and the choice registered is a MaterialChoice on paper, so the native
        // preview will offer this grid. The listener is the only thing that refuses it.
        ItemStack impostor = new ItemStack(Material.PAPER);
        var meta = impostor.getItemMeta();
        meta.displayName(net.kyori.adventure.text.Component.text("Lightning Sword"));
        impostor.setItemMeta(meta);

        assertFalse(listener.accepts(recipe, matrix(new ItemStack(Material.PAPER), impostor), null),
            "a renamed vanilla item never satisfies a custom ingredient");
        assertFalse(listener.accepts(recipe, matrix(new ItemStack(Material.PAPER), new ItemStack(Material.PAPER)), null),
            "and neither does a plain carrier stack");
    }

    @Test
    void refusesACustomStackInsideAnUnownedRecipeUnlessItsOwnPolicyAllowsIt() throws Exception {
        ContentPlan denying = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ItemStack granted = factory.create(denying, sword(denying), 1);
        Recipe foreign = new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString("minecraft:paper_from_sword")),
            new ItemStack(Material.BOOK)).addIngredient(Material.PAPER);

        assertFalse(new BukkitContentCraftListener(denying, factory).accepts(foreign, matrix(granted), null),
            "vanilla substitution is denied by default");

        ContentPlan allowing = withVanillaSubstitution(denying);
        assertTrue(new BukkitContentCraftListener(allowing, factory).accepts(foreign, matrix(granted), null),
            "and permitted once the item opts in");
    }

    @Test
    void refusesAnEnchantedVanillaImpostorJustAsItRefusesARenamedOne() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        Recipe recipe = ownedShapeless(plan);

        ItemStack enchanted = new ItemStack(Material.PAPER);
        enchanted.addUnsafeEnchantment(org.bukkit.enchantments.Enchantment.UNBREAKING, 3);

        assertFalse(listener.accepts(recipe, matrix(new ItemStack(Material.PAPER), enchanted), null),
            "enchanting a vanilla stack does not lend it a custom identity either");
    }

    @Test
    void aVanillaIngredientInsideAnOwnedRecipeAlsoExcludesCustomCarriers() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ItemStack granted = factory.create(plan, sword(plan), 1);
        // The fixture's shapeless recipe pairs one vanilla paper ingredient with the custom one.
        // The custom stack must satisfy only the second, never stand in for the first.
        Recipe recipe = ownedShapeless(plan);

        assertFalse(new BukkitContentCraftListener(plan, factory)
                .accepts(recipe, matrix(granted, granted), null),
            "one granted stack cannot satisfy both the custom and the vanilla ingredient");
        assertTrue(new BukkitContentCraftListener(plan, factory)
                .accepts(recipe, matrix(new ItemStack(Material.PAPER), granted), null),
            "the correct pairing still resolves");
    }

    @Test
    void aTagIngredientExcludesACustomCarrierUnlessTheItemOptsIn() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ContentPlan.ItemDefinition logItem = new ContentPlan.ItemDefinition(
            "theatron:living_log", "minecraft:oak_log", sword(plan).presentation(),
            List.of(), List.of(), List.of());
        ContentPlan denying = tagRecipePlan(plan, logItem);
        ItemStack granted = factory.create(denying, logItem, 1);
        Recipe recipe = new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString("theatron:from_logs")),
            new ItemStack(Material.PAPER)).addIngredient(Material.OAK_LOG);

        assertFalse(new BukkitContentCraftListener(denying, factory).accepts(recipe, matrix(granted), null),
            "a custom item on a tagged carrier does not satisfy the tag by default");

        ContentPlan.ItemDefinition opted = new ContentPlan.ItemDefinition(
            logItem.key(), logItem.carrierMaterial(), logItem.presentation(), List.of(),
            List.of(substitutionAllowed()), List.of());
        ContentPlan allowing = tagRecipePlan(plan, opted);
        assertTrue(new BukkitContentCraftListener(allowing, factory)
                .accepts(recipe, matrix(factory.create(allowing, opted, 1)), null),
            "and satisfies it once the item opts in");
    }

    @Test
    void aGatedRecipeNeedsARealPlayerHoldingItsPermission() throws Exception {
        ContentPlan plan = gatedPlan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        Recipe recipe = new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString("theatron:gated")),
            new ItemStack(Material.PAPER)).addIngredient(Material.PAPER);
        ItemStack[] grid = matrix(new ItemStack(Material.PAPER));

        assertFalse(listener.accepts(recipe, grid, null),
            "automation has no player actor, so it can never reach a gated recipe");

        var unauthorized = MockBukkit.getMock().addPlayer();
        assertFalse(listener.accepts(recipe, grid, unauthorized),
            "a player without the permission is refused");

        var authorized = MockBukkit.getMock().addPlayer();
        authorized.addAttachment(MockBukkit.createMockPlugin(), "theatron.recipe.gated", true);
        assertTrue(listener.accepts(recipe, grid, authorized),
            "and allowed once they hold it");
    }

    @Test
    void anUngatedRecipeIsUnaffectedByTheAbsenceOfAnActor() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ItemStack granted = factory.create(plan, sword(plan), 1);
        assertTrue(new BukkitContentCraftListener(plan, factory)
                .accepts(ownedShapeless(plan), matrix(new ItemStack(Material.PAPER), granted), null),
            "an ungated recipe must not start requiring a player just because gating exists");
    }

    @Test
    void aRecipeFromARetiredDeploymentCannotCommitUnderTheCurrentOne() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentRecipeRules rules = new ContentRecipeRules(plan, StatefulContentFixture.paperItems());

        Recipe stale = new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString("theatron:from_a_previous_plan")),
            new ItemStack(Material.PAPER)).addIngredient(Material.PAPER);
        assertTrue(rules.isRetiredOwnedRecipe(stale),
            "our namespace but absent from the active plan means the deployment that owned it is gone");

        assertFalse(rules.isRetiredOwnedRecipe(ownedShapeless(plan)),
            "a recipe the active plan still owns is not retired");
        Recipe foreign = new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString("otherplugin:bread")),
            new ItemStack(Material.BREAD)).addIngredient(Material.WHEAT);
        assertFalse(rules.isRetiredOwnedRecipe(foreign),
            "and another plugin's recipe is never ours to retire");
    }

    /** One paper-consuming recipe behind an explicit permission. */
    private static ContentPlan gatedPlan() throws Exception {
        ContentPlan source = ContentRuntimeFixture.plan();
        ContentPlan.ItemDefinition item = sword(source);
        ContentPlan.RecipeDefinition gated = new ContentPlan.ShapelessRecipeDefinition(
            "theatron:gated", item.key(), 1, "theatron.recipe.gated",
            List.of(new ContentPlan.MaterialIngredient("minecraft:paper", 1)));
        return new ContentPlan(source.acquiredDeploymentId(), source.presentationInputHash(),
            java.util.Map.of(item.key(), item), java.util.Map.of(gated.key(), gated), List.of());
    }

    /** One item on a tagged carrier, consumed by one owned tag recipe. */
    private static ContentPlan tagRecipePlan(ContentPlan source, ContentPlan.ItemDefinition item) {
        ContentPlan.RecipeDefinition recipe = new ContentPlan.ShapelessRecipeDefinition(
            "theatron:from_logs", item.key(), 1, null,
            List.of(new ContentPlan.TagIngredient("minecraft:logs", List.of("minecraft:oak_log"), 1)));
        return new ContentPlan(source.acquiredDeploymentId(), source.presentationInputHash(),
            java.util.Map.of(item.key(), item), java.util.Map.of(recipe.key(), recipe), List.of());
    }

    @Test
    void aContainerIsNeverConsumedByAnyGrid() throws Exception {
        ContentPlan.ItemDefinition backpack = new ContentPlan.ItemDefinition(
            "theatron:satchel", "minecraft:paper", sword(ContentRuntimeFixture.plan()).presentation(),
            List.of(), List.of(new ContentPlan.BackpackCapability("theatron:backpack", 3)), List.of());
        ContentPlan plan = new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH,
            java.util.Map.of(backpack.key(), backpack), java.util.Map.of());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ItemStack filled = factory.create(plan, backpack, 1);
        Recipe foreign = new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString("minecraft:paper_from_satchel")),
            new ItemStack(Material.BOOK)).addIngredient(Material.PAPER);

        assertFalse(new BukkitContentCraftListener(plan, factory).accepts(foreign, matrix(filled), null),
            "its contents live outside the stack, so any grid that consumed it would orphan them");
    }

    @Test
    void aShapedRecipeMatchesByPositionAndAcceptsOnlyItsHorizontalMirror() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        // Both ingredients sit on the paper carrier, so the native preview offers every arrangement of
        // the two stacks. Position is the only thing that tells a valid grid from a flipped one.
        ContentPlan plan = plan(List.of(sword), List.of(
            shaped("theatron:stacked", sword, "A", "B"),
            shaped("theatron:side_by_side", sword, "AB")));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        ItemStack granted = factory.create(plan, sword, 1);
        ItemStack paper = new ItemStack(Material.PAPER);
        Recipe stacked = recipe("theatron:stacked");
        Recipe sideBySide = recipe("theatron:side_by_side");

        assertTrue(listener.accepts(stacked, grid(1, granted, 4, paper), null), "as authored");
        assertTrue(listener.accepts(stacked, grid(5, granted, 8, paper), null), "anywhere in the grid");
        assertTrue(listener.accepts(stacked, new ItemStack[] { granted, null, paper, null }, null),
            "and in the 2×2 inventory grid");
        assertFalse(listener.accepts(stacked, grid(1, paper, 4, granted), null),
            "a vertically flipped arrangement is a different recipe");
        assertFalse(listener.accepts(stacked, grid(3, granted, 4, paper), null),
            "and so is one laid on its side");
        assertFalse(listener.accepts(stacked, grid(1, granted, 4, paper, 8, new ItemStack(Material.PAPER)), null),
            "a stray stack outside the pattern is not ignored");

        assertTrue(listener.accepts(sideBySide, grid(3, granted, 4, paper), null));
        assertTrue(listener.accepts(sideBySide, grid(3, paper, 4, granted), null),
            "vanilla accepts the horizontal mirror, so the narrowing must too");
    }

    @Test
    void aShapelessRecipeFindsThePairingThatFirstFitMisses() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan.ItemDefinition customLog = new ContentPlan.ItemDefinition(
            "theatron:living_log", "minecraft:oak_log", sword.presentation(), List.of(), List.of(), List.of());
        ContentPlan plan = plan(List.of(sword, customLog), List.of(new ContentPlan.ShapelessRecipeDefinition(
            "theatron:two_logs", sword.key(), 1, null, List.of(
                new ContentPlan.TagIngredient("minecraft:logs",
                    List.of("minecraft:birch_log", "minecraft:oak_log"), 1),
                new ContentPlan.MaterialIngredient("minecraft:oak_log", 1)))));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        Recipe recipe = recipe("theatron:two_logs");

        // First-fit gives the oak log to the tag and is left with birch for the oak ingredient.
        assertTrue(listener.accepts(recipe,
                matrix(new ItemStack(Material.OAK_LOG), new ItemStack(Material.BIRCH_LOG)), null),
            "oak and birch satisfy the pair once birch goes to the tag");
        assertFalse(listener.accepts(recipe,
                matrix(new ItemStack(Material.BIRCH_LOG), new ItemStack(Material.BIRCH_LOG)), null),
            "without an oak log there is no pairing at all");
        assertFalse(listener.accepts(recipe,
                matrix(new ItemStack(Material.BIRCH_LOG), factory.create(plan, customLog, 1)), null),
            "and a custom log still satisfies neither ingredient by default");
    }

    @Test
    void everyCookingStationReachesExactlyOneHandler() {
        // Bukkit dispatches through the handler list of the class that declares it. FurnaceSmeltEvent
        // declares none, so the BlockCookEvent handler receives furnace, blast furnace and smoker cooks
        // as well as campfire ones. A target that gave it a list of its own would break that routing.
        assertThrows(NoSuchMethodException.class,
            () -> FurnaceSmeltEvent.class.getDeclaredMethod("getHandlerList"));
        List<Class<?>> cooking = new ArrayList<>();
        for (var method : BukkitContentCraftListener.class.getDeclaredMethods()) {
            if (method.getAnnotation(EventHandler.class) == null) continue;
            Class<?> type = method.getParameterTypes()[0];
            if (type.isAssignableFrom(FurnaceSmeltEvent.class)) cooking.add(type);
        }
        assertEquals(List.of(BlockCookEvent.class), cooking,
            "one handler for every station; a second one on the subclass would see furnace cooks twice");
    }

    @Test
    void cookingAtEveryStationIsHeldToTheDeclaredIdentity() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan plan = plan(List.of(sword), List.of(
            cooking("theatron:cook_furnace", sword, ContentPlan.CookingStation.FURNACE),
            cooking("theatron:cook_blasting", sword, ContentPlan.CookingStation.BLASTING),
            cooking("theatron:cook_smoking", sword, ContentPlan.CookingStation.SMOKING),
            cooking("theatron:cook_campfire", sword, ContentPlan.CookingStation.CAMPFIRE)));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        ItemStack granted = factory.create(plan, sword, 1);
        ItemStack impostor = new ItemStack(Material.PAPER);
        ItemStack result = new ItemStack(Material.PAPER);
        var block = MockBukkit.getMock().addSimpleWorld("kitchen").getBlockAt(0, 64, 0);
        List<CookingRecipe<?>> furnaces = List.of(
            new FurnaceRecipe(key("theatron:cook_furnace"), result, Material.PAPER, 0, 200),
            new BlastingRecipe(key("theatron:cook_blasting"), result, Material.PAPER, 0, 100),
            new SmokingRecipe(key("theatron:cook_smoking"), result, Material.PAPER, 0, 100));
        CampfireRecipe campfire = new CampfireRecipe(key("theatron:cook_campfire"), result, Material.PAPER, 0, 600);

        // Real dispatch, so the routing the previous case asserts is exercised rather than assumed.
        MockBukkit.getMock().getPluginManager().registerEvents(listener, MockBukkit.createMockPlugin("CookingProbe"));
        try {
            for (CookingRecipe<?> recipe : furnaces) {
                assertTrue(dispatched(new FurnaceSmeltEvent(block, impostor, result, recipe)).isCancelled(),
                    recipe.getKey() + " refuses a plain stack of the carrier");
                assertFalse(dispatched(new FurnaceSmeltEvent(block, granted, result, recipe)).isCancelled(),
                    recipe.getKey() + " cooks the granted item");
            }
            assertTrue(dispatched(new BlockCookEvent(block, impostor, result, campfire)).isCancelled(),
                "the campfire refuses a plain stack of the carrier");
            assertFalse(dispatched(new BlockCookEvent(block, granted, result, campfire)).isCancelled(),
                "and cooks the granted item");
        } finally {
            HandlerList.unregisterAll(listener);
        }
    }

    @Test
    void aGatedCookingRecipeIsUnreachableBecauseNoStationHasAPlayer() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan plan = plan(List.of(sword), List.of(new ContentPlan.CookingRecipeDefinition(
            "theatron:cook_gated", sword.key(), 1, "theatron.recipe.gated", ContentPlan.CookingStation.FURNACE,
            new ContentPlan.ContentIngredient(sword.key(), 1), 0, 200)));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ContentRecipeRules rules = new ContentRecipeRules(plan, factory);
        ItemStack granted = factory.create(plan, sword, 1);

        assertEquals(new ContentRecipeRules.Cooking.Refused("theatron:cook_gated"),
            rules.cooking(ContentPlan.CookingStation.FURNACE, granted, List.of()),
            "a hopper-fed station has no actor to hold the permission, even with the right input");
        assertEquals(ContentRecipeRules.Cooking.NONE, rules.cooking(ContentPlan.CookingStation.FURNACE,
                new ItemStack(Material.PAPER), List.of(furnace("theatron:cook_from_a_previous_plan", Material.PAPER, Material.DIAMOND))),
            "a recipe from a retired deployment is not a recipe of this plan");
        assertInstanceOf(ContentRecipeRules.Cooking.Cooks.class, rules.cooking(ContentPlan.CookingStation.FURNACE,
                new ItemStack(Material.BEEF), List.of(furnace("minecraft:cooked_beef", Material.BEEF, Material.COOKED_BEEF))),
            "vanilla cooking is not ours to police");
    }

    @Test
    void aVanillaCookingRecipeIsHeldToTheSameSubstitutionPolicyAsTheBench() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        CookingRecipe<?> vanilla = furnace("minecraft:cooked_paper", Material.PAPER, Material.GUNPOWDER);

        assertInstanceOf(ContentRecipeRules.Cooking.Refused.class, resolved(sword, vanilla),
            "a custom stack is not fed to a vanilla cooking recipe by default");
        assertInstanceOf(ContentRecipeRules.Cooking.Cooks.class, resolved(withCapability(sword, substitutionAllowed()), vanilla),
            "unless its policy opts in");
        assertInstanceOf(ContentRecipeRules.Cooking.Refused.class,
            resolved(withCapability(sword, new ContentPlan.BackpackCapability("theatron:backpack", 3)), vanilla),
            "and a container is never cooked");
    }

    @Test
    void anOwnedCookingRecipeConvertsTheWholeStackAndWinsOverVanilla() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan plan = plan(List.of(sword), List.of(new ContentPlan.CookingRecipeDefinition("theatron:reforge",
            sword.key(), 2, null, ContentPlan.CookingStation.FURNACE, new ContentPlan.ContentIngredient(sword.key(), 1), 0, 200)));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        ContentRecipeRules rules = new ContentRecipeRules(plan, factory);
        ItemStack input = factory.create(plan, sword, 1);
        var vanillaPaper = new FurnaceRecipe(key("minecraft:paper_ash"), new ItemStack(Material.GUNPOWDER), Material.PAPER, 0, 200);

        List<ItemStack> cooked = rules.cooked(input, List.<Recipe>of(vanillaPaper));
        assertEquals(2, cooked.stream().mapToInt(ItemStack::getAmount).sum(), "one input unit yields the result amount");
        for (ItemStack stack : cooked) {
            assertEquals(sword.key(), factory.itemKey(stack), "the owned recipe is resolved, not the vanilla one");
            assertTrue(stack.getAmount() <= stack.getMaxStackSize());
        }
        assertTrue(rules.cooked(new ItemStack(Material.AIR), List.<Recipe>of()).isEmpty());
    }

    @Test
    void automaticCookingFollowsTheStationRulesForGatedVanillaRetiredAndProtectedInputs() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        var paperAsh = new FurnaceRecipe(key("minecraft:paper_ash"), new ItemStack(Material.GUNPOWDER), Material.PAPER, 0, 200);
        var beef = new FurnaceRecipe(key("minecraft:cooked_beef"), new ItemStack(Material.COOKED_BEEF), Material.BEEF, 0, 200);
        var retired = new FurnaceRecipe(key("theatron:from_a_previous_plan"), new ItemStack(Material.DIAMOND), Material.PAPER, 0, 200);

        ContentPlan gated = plan(List.of(sword), List.of(new ContentPlan.CookingRecipeDefinition("theatron:cook_gated",
            sword.key(), 1, "theatron.recipe.gated", ContentPlan.CookingStation.FURNACE,
            new ContentPlan.ContentIngredient(sword.key(), 1), 0, 200)));
        assertTrue(new ContentRecipeRules(gated, factory).cooked(factory.create(gated, sword, 1),
            List.<Recipe>of(paperAsh)).isEmpty(), "a gated recipe has no actor, and the item may not feed vanilla");

        ContentPlan none = plan(List.of(sword), List.of());
        ContentRecipeRules rules = new ContentRecipeRules(none, factory);
        List<ItemStack> steak = rules.cooked(new ItemStack(Material.BEEF, 5), List.<Recipe>of(paperAsh, beef));
        assertEquals(List.of(new ItemStack(Material.COOKED_BEEF, 5)), steak, "vanilla cooking keeps the quantity");
        assertTrue(rules.cooked(new ItemStack(Material.PAPER, 3), List.<Recipe>of(retired)).isEmpty(),
            "a recipe left behind by a retired deployment never cooks");
        assertTrue(rules.cooked(factory.create(none, sword, 1), List.<Recipe>of(paperAsh)).isEmpty(),
            "a custom stack is not fed to vanilla cooking by default");

        ContentPlan opted = plan(List.of(withCapability(sword, substitutionAllowed())), List.of());
        ContentPlan.ItemDefinition optedSword = opted.items().get(sword.key());
        assertEquals(List.of(new ItemStack(Material.GUNPOWDER)), new ContentRecipeRules(opted, factory)
            .cooked(factory.create(opted, optedSword, 1), List.<Recipe>of(paperAsh)), "unless its policy opts in");

        ContentPlan backpack = plan(List.of(withCapability(sword, new ContentPlan.BackpackCapability("theatron:backpack", 3))),
            List.of(new ContentPlan.CookingRecipeDefinition("theatron:cook_backpack", sword.key(), 1, null,
                ContentPlan.CookingStation.FURNACE, new ContentPlan.ContentIngredient(sword.key(), 1), 0, 200)));
        assertTrue(new ContentRecipeRules(backpack, factory).cooked(factory.create(backpack, backpack.items().get(sword.key()), 1),
            List.<Recipe>of(paperAsh)).isEmpty(), "a container is never cooked, by any recipe");
    }

    /**
     * Ticket 11's first criterion: the stations and automatic smelting take one answer from one resolver.
     *
     * <p>Each station is driven with every recipe Paper could have chosen for the input — each
     * registration of that station whose choice takes it, ours exactly as {@link BukkitContentRecipePlatform}
     * registers them, and the server's — because which one Paper picks depends on its recipe order and its
     * last-used cache, neither of which a plugin controls. Whatever it picked, the station must answer
     * what the resolver answers, and at the furnace that must be exactly what a smelting tool makes of
     * the same input.
     */
    @Test
    void theStationsAndAutomaticSmeltingTakeOneAnswerFromOneResolver() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan.ItemDefinition ember = renamed(sword, "theatron:ember");
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentRecipePlatform platform = new BukkitContentRecipePlatform(factory);
        Block block = MockBukkit.getMock().addSimpleWorld("cooking_matrix").getBlockAt(0, 64, 0);
        String gate = "theatron.recipe.gated";
        var furnace = ContentPlan.CookingStation.FURNACE;
        var paper = new ContentPlan.MaterialIngredient("minecraft:paper", 1);
        var rawGold = new ContentPlan.MaterialIngredient("minecraft:raw_gold", 1);
        // What a real server holds besides our registrations: raw gold cooks at the furnace and the blast
        // furnace, beef at three stations, and one registration was left behind by a retired deployment.
        List<Recipe> server = List.of(
            furnace("minecraft:gold_ingot_from_smelting_raw_gold", Material.RAW_GOLD, Material.GOLD_INGOT),
            new BlastingRecipe(key("minecraft:gold_ingot_from_blasting_raw_gold"), new ItemStack(Material.GOLD_INGOT), Material.RAW_GOLD, 0.7f, 100),
            furnace("minecraft:paper_ash", Material.PAPER, Material.GUNPOWDER),
            furnace("minecraft:cooked_beef", Material.BEEF, Material.COOKED_BEEF),
            new SmokingRecipe(key("minecraft:cooked_beef_from_smoking"), new ItemStack(Material.COOKED_BEEF), Material.BEEF, 0.35f, 100),
            new CampfireRecipe(key("minecraft:cooked_beef_from_campfire_cooking"), new ItemStack(Material.COOKED_BEEF), Material.BEEF, 0.35f, 600),
            furnace("theatron:from_a_previous_plan", Material.PAPER, Material.DIAMOND));
        Map<String, List<ContentPlan.RecipeDefinition>> ownedSets = new LinkedHashMap<>();
        ownedSets.put("none", List.of());
        ownedSets.put("identity", List.of(owned("theatron:from_the_sword", sword, null, furnace,
            new ContentPlan.ContentIngredient(sword.key(), 1))));
        ownedSets.put("blasting only", List.of(owned("theatron:from_paper", sword, null, ContentPlan.CookingStation.BLASTING, paper)));
        ownedSets.put("gated raw gold", List.of(owned("theatron:gated_from_raw_gold", sword, gate, furnace, rawGold)));
        ownedSets.put("raw gold", List.of(owned("theatron:from_raw_gold", sword, null, furnace, rawGold)));
        ownedSets.put("two for paper", List.of(owned("theatron:a_paper", sword, null, furnace, paper),
            owned("theatron:b_paper", ember, null, furnace, paper)));
        ownedSets.put("gated first", List.of(owned("theatron:a_gated_paper", sword, gate, furnace, paper),
            owned("theatron:b_paper", ember, null, furnace, paper)));
        ownedSets.put("gated smoking", List.of(owned("theatron:gated_from_beef", sword, gate, ContentPlan.CookingStation.SMOKING,
            new ContentPlan.MaterialIngredient("minecraft:beef", 1))));
        Map<String, ContentPlan.ItemDefinition> variants = new LinkedHashMap<>();
        variants.put("plain", sword);
        variants.put("opted", withCapability(sword, substitutionAllowed()));
        variants.put("container", withCapability(sword, new ContentPlan.BackpackCapability("theatron:backpack", 3)));

        Map<String, Yield> answers = new HashMap<>();
        int stationCases = 0, smeltingCases = 0, smelted = 0;
        for (var variant : variants.entrySet()) {
            for (var set : ownedSets.entrySet()) {
                ContentPlan plan = plan(List.of(variant.getValue(), ember), set.getValue());
                List<Recipe> registered = new ArrayList<>();
                for (ContentPlan.RecipeDefinition definition : set.getValue()) {
                    registered.add(platform.translate(key(definition.key()), definition, plan));
                }
                registered.addAll(server);
                ContentRecipeRules rules = new ContentRecipeRules(plan, factory);
                BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory, registered);
                Map<String, ItemStack> inputs = new LinkedHashMap<>();
                inputs.put("item", factory.create(plan, variant.getValue(), 1));
                inputs.put("paper", new ItemStack(Material.PAPER, 3));
                inputs.put("raw gold", new ItemStack(Material.RAW_GOLD, 3));
                inputs.put("beef", new ItemStack(Material.BEEF, 3));
                for (var input : inputs.entrySet()) {
                    for (ContentPlan.CookingStation station : ContentPlan.CookingStation.values()) {
                        String name = set.getKey() + "/" + variant.getKey() + "/" + input.getKey() + "/" + station;
                        Yield atStation = atStation(listener, registered, station, input.getValue(), block, factory);
                        assertEquals(Yield.of(rules.cooking(station, input.getValue(), registered), input.getValue(), factory),
                            atStation, name + ": the station answers what the resolver answers");
                        answers.put(name, atStation);
                        stationCases++;
                        if (station != furnace) continue;
                        assertEquals(atStation, Yield.of(rules.cooked(input.getValue(), registered), factory),
                            name + ": a smelting tool makes exactly what the furnace makes");
                        smeltingCases++;
                        if (!Yield.NOTHING.equals(atStation)) smelted++;
                    }
                }
            }
        }
        assertEquals(384, stationCases);
        assertEquals(96, smeltingCases);
        assertTrue(smelted > 0 && smelted < smeltingCases, "the matrix holds both answers: " + smelted);

        Yield gold = new Yield("minecraft:gold_ingot", 3);
        Yield gunpowder = new Yield("minecraft:gunpowder", 3);
        Yield steak = new Yield("minecraft:cooked_beef", 3);
        assertEquals(Yield.NOTHING, answers.get("gated raw gold/plain/raw gold/FURNACE"),
            "a refused recipe of ours is not passed over for the server's gold ingot");
        assertEquals(gold, answers.get("gated raw gold/plain/raw gold/BLASTING"), "the gate is the furnace recipe's alone");
        assertEquals(gold, answers.get("none/plain/raw gold/FURNACE"));
        assertEquals(new Yield(sword.key(), 3), answers.get("raw gold/plain/raw gold/FURNACE"), "ours before the server's");
        assertEquals(new Yield(sword.key(), 3), answers.get("two for paper/plain/paper/FURNACE"), "ours in key order");
        assertEquals(Yield.NOTHING, answers.get("gated first/plain/paper/FURNACE"), "and no fall-through among ours either");
        assertEquals(new Yield(sword.key(), 1), answers.get("identity/plain/item/FURNACE"));
        assertEquals(gunpowder, answers.get("identity/plain/paper/FURNACE"),
            "the carrier without the identity is plain paper, which the server's recipe takes");
        assertEquals(Yield.NOTHING, answers.get("identity/container/item/FURNACE"), "a container is never cooked");
        assertEquals(Yield.NOTHING, answers.get("none/plain/item/FURNACE"), "one of ours does not feed a vanilla recipe by default");
        assertEquals(new Yield("minecraft:gunpowder", 1), answers.get("none/opted/item/FURNACE"), "unless its policy opts in");
        assertEquals(gunpowder, answers.get("none/plain/paper/FURNACE"), "a retired registration never cooks");
        assertEquals(new Yield(sword.key(), 3), answers.get("blasting only/plain/paper/BLASTING"));
        assertEquals(gunpowder, answers.get("blasting only/plain/paper/FURNACE"), "smelting is a furnace: a blast furnace's recipe is not its");
        assertEquals(Yield.NOTHING, answers.get("gated smoking/plain/beef/SMOKING"));
        assertEquals(steak, answers.get("gated smoking/plain/beef/FURNACE"));
        assertEquals(steak, answers.get("gated smoking/plain/beef/CAMPFIRE"));
    }

    /**
     * Drives the station once for every recipe Paper could have run for {@code input} and requires one
     * answer. When there is none, Paper never starts the cook.
     */
    private static Yield atStation(
        BukkitContentCraftListener listener,
        List<Recipe> registered,
        ContentPlan.CookingStation station,
        ItemStack input,
        Block block,
        ContentItemFactory factory
    ) {
        Set<Yield> answers = new HashSet<>();
        for (Recipe recipe : registered) {
            if (!(recipe instanceof CookingRecipe<?> cooking) || ContentRecipeRules.station(cooking) != station
                || !cooking.getInputChoice().test(input)) continue;
            // Paper hands over the whole input slot and one unit's result.
            BlockCookEvent event = station == ContentPlan.CookingStation.CAMPFIRE
                ? new BlockCookEvent(block, input.clone(), cooking.getResult(), cooking)
                : new FurnaceSmeltEvent(block, input.clone(), cooking.getResult(), cooking);
            listener.onCook(event);
            answers.add(event.isCancelled() ? Yield.NOTHING : Yield.of(event.getResult(), input.getAmount(), factory));
        }
        if (answers.isEmpty()) return Yield.NOTHING;
        assertEquals(1, answers.size(), "the answer does not depend on which recipe Paper picked: " + answers);
        return answers.stream().findFirst().orElseThrow();
    }

    /** What one input comes to once cooked: the result's identity and its total amount. */
    private record Yield(String identity, long amount) {
        static final Yield NOTHING = new Yield("nothing", 0);

        static Yield of(ContentRecipeRules.Cooking cooking, ItemStack input, ContentItemFactory factory) {
            return cooking instanceof ContentRecipeRules.Cooking.Cooks cooks
                ? of(cooks.result(), input.getAmount(), factory)
                : NOTHING;
        }

        static Yield of(ItemStack result, int units, ContentItemFactory factory) {
            return new Yield(identity(result, factory), (long) result.getAmount() * units);
        }

        static Yield of(List<ItemStack> smelted, ContentItemFactory factory) {
            if (smelted.isEmpty()) return NOTHING;
            Set<String> identities = new HashSet<>();
            long total = 0;
            for (ItemStack stack : smelted) {
                identities.add(identity(stack, factory));
                total += stack.getAmount();
            }
            assertEquals(1, identities.size(), "one recipe per drop: " + identities);
            return new Yield(identities.stream().findFirst().orElseThrow(), total);
        }

        private static String identity(ItemStack stack, ContentItemFactory factory) {
            String itemKey = factory.itemKey(stack);
            return itemKey != null ? itemKey : stack.getType().getKey().toString();
        }
    }

    private static ContentRecipeRules.Cooking resolved(ContentPlan.ItemDefinition item, CookingRecipe<?> recipe) {
        ContentPlan plan = plan(List.of(item), List.of());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        return new ContentRecipeRules(plan, factory)
            .cooking(ContentRecipeRules.station(recipe), factory.create(plan, item, 1), List.of(recipe));
    }

    private static FurnaceRecipe furnace(String key, Material input, Material result) {
        return new FurnaceRecipe(key(key), new ItemStack(result), input, 0.1f, 200);
    }

    private static ContentPlan.RecipeDefinition owned(
        String key,
        ContentPlan.ItemDefinition result,
        String permission,
        ContentPlan.CookingStation station,
        ContentPlan.Ingredient ingredient
    ) {
        return new ContentPlan.CookingRecipeDefinition(key, result.key(), 1, permission, station, ingredient, 0, 200);
    }

    /** The same Definition under another key, so two of our recipes can have results told apart. */
    private static ContentPlan.ItemDefinition renamed(ContentPlan.ItemDefinition item, String key) {
        return new ContentPlan.ItemDefinition(key, item.carrierMaterial(), item.presentation(), item.components(),
            item.capabilities(), item.persistentData(), item.interactionBindings());
    }

    @Test
    void theNativeCrafterNeverCompletesOneOfOurRecipes() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, StatefulContentFixture.paperItems());
        var block = MockBukkit.getMock().addSimpleWorld("workshop").getBlockAt(0, 64, 0);

        // Refused on the recipe alone: no grid, however correct, qualifies the Crafter for custom crafting.
        CrafterCraftEvent owned = new CrafterCraftEvent(block, ownedShapeless(plan), new ItemStack(Material.PAPER));
        listener.onCrafterCraft(owned);
        assertTrue(owned.isCancelled(), "an active owned recipe is refused");

        CrafterCraftEvent retired = new CrafterCraftEvent(block,
            (ShapelessRecipe) recipe("theatron:from_a_previous_plan"), new ItemStack(Material.PAPER));
        listener.onCrafterCraft(retired);
        assertTrue(retired.isCancelled(), "and so is a retired one");
        // A vanilla recipe the Crafter runs goes through accepts(...) with no actor; the substitution
        // and protection cases above cover that decision.
    }

    @Test
    void theStonecutterHoldsAnOwnedRecipeToItsDeclaredIdentity() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan plan = plan(List.of(sword), List.of(
            stonecutting("theatron:cut", sword, null),
            stonecutting("theatron:cut_gated", sword, "theatron.recipe.gated")));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        ItemStack granted = factory.create(plan, sword, 1);
        var player = MockBukkit.getMock().addPlayer();

        assertTrue(listener.stonecutterAccepts(cutting("theatron:cut"), granted, player));
        assertFalse(listener.stonecutterAccepts(cutting("theatron:cut"), new ItemStack(Material.PAPER), player),
            "the recipe is registered on the carrier material, so the cutter offers it for a plain stack");
        assertFalse(listener.stonecutterAccepts(cutting("theatron:cut_gated"), granted, player),
            "a gated recipe needs the permission here as at the bench");
        assertFalse(listener.stonecutterAccepts(cutting("theatron:cut_retired"), granted, player),
            "and a retired recipe never completes");
    }

    @Test
    void theStonecutterAppliesTheItemsOwnPolicyToEveryRecipeItOffers() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        StonecuttingRecipe vanilla = cutting("minecraft:paper_slab");
        var player = MockBukkit.getMock().addPlayer();

        assertTrue(listenerFor(sword).stonecutterAccepts(vanilla, new ItemStack(Material.PAPER), player),
            "a plain stack is vanilla's business");
        assertFalse(stonecutterAccepts(sword, vanilla, player),
            "a custom stack is not substituted into a vanilla recipe by default");
        assertTrue(stonecutterAccepts(withCapability(sword, substitutionAllowed()), vanilla, player),
            "unless its policy opts in");
        assertFalse(stonecutterAccepts(withCapability(sword, new ContentPlan.VanillaPolicyCapability(
                "theatron:vanilla-policy", true, false, false, true, false, false, false,
                Set.of(ContentPlan.VanillaTransformation.STONECUTTING))), vanilla, player),
            "and never once the Creator denied stonecutting");
        assertFalse(stonecutterAccepts(withCapability(sword,
                new ContentPlan.BackpackCapability("theatron:backpack", 3)), vanilla, player),
            "a container is never cut, whatever its policy says");
    }

    @Test
    void takingTheStonecutterResultReChecksTheInputThatIsThereNow() throws Exception {
        ContentPlan.ItemDefinition sword = sword(ContentRuntimeFixture.plan());
        ContentPlan plan = plan(List.of(sword), List.of(stonecutting("theatron:cut", sword, null)));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentCraftListener listener = new BukkitContentCraftListener(plan, factory);
        ItemStack granted = factory.create(plan, sword, 1);
        var player = MockBukkit.getMock().addPlayer();
        StonecuttingRecipe cut = cutting("theatron:cut");

        // MockBukkit builds no stonecutter view, so the view is stubbed with exactly what the server
        // exposes: the selected index into the offered recipes, and the input slot.
        StonecutterInventory cutter = Mockito.mock(StonecutterInventory.class);
        StonecutterView view = Mockito.mock(StonecutterView.class);
        Mockito.when(view.getTopInventory()).thenReturn(cutter);
        Mockito.when(view.getRecipes()).thenReturn(List.of(cut));
        Mockito.when(view.getSelectedRecipeIndex()).thenReturn(0);
        Mockito.when(view.getPlayer()).thenReturn(player);

        // Vanilla keeps the selection when a stack of the same material replaces the input, so a
        // stand-in swapped in after a valid selection reaches the result slot with our recipe still on.
        Mockito.when(cutter.getInputItem()).thenReturn(new ItemStack(Material.PAPER));
        InventoryClickEvent take = click(view, 1);
        listener.onStonecutterTake(take);
        assertTrue(take.isCancelled(), "the take is refused for the stand-in");

        InventoryClickEvent input = click(view, 0);
        listener.onStonecutterTake(input);
        assertFalse(input.isCancelled(), "only the result slot is a take");

        PlayerStonecutterRecipeSelectEvent select = new PlayerStonecutterRecipeSelectEvent(player, cutter, cut);
        listener.onStonecutterSelect(select);
        assertTrue(select.isCancelled(), "and the selection is refused up front, so no result is shown");

        Mockito.when(cutter.getInputItem()).thenReturn(granted);
        InventoryClickEvent genuine = click(view, 1);
        listener.onStonecutterTake(genuine);
        assertFalse(genuine.isCancelled(), "the granted item is cut");
        PlayerStonecutterRecipeSelectEvent chosen = new PlayerStonecutterRecipeSelectEvent(player, cutter, cut);
        listener.onStonecutterSelect(chosen);
        assertFalse(chosen.isCancelled());
    }

    private static <T extends org.bukkit.event.Event> T dispatched(T event) {
        MockBukkit.getMock().getPluginManager().callEvent(event);
        return event;
    }

    private static InventoryClickEvent click(StonecutterView view, int rawSlot) {
        return new InventoryClickEvent(view,
            rawSlot == 1 ? InventoryType.SlotType.RESULT : InventoryType.SlotType.CRAFTING,
            rawSlot, ClickType.SHIFT_LEFT, InventoryAction.MOVE_TO_OTHER_INVENTORY);
    }

    private static boolean stonecutterAccepts(
        ContentPlan.ItemDefinition item,
        StonecuttingRecipe recipe,
        org.bukkit.entity.Player player
    ) {
        ContentPlan plan = plan(List.of(item), List.of());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        return new BukkitContentCraftListener(plan, factory).stonecutterAccepts(recipe, factory.create(plan, item, 1), player);
    }

    private static BukkitContentCraftListener listenerFor(ContentPlan.ItemDefinition item) {
        return new BukkitContentCraftListener(plan(List.of(item), List.of()), StatefulContentFixture.paperItems());
    }

    private static ContentPlan plan(List<ContentPlan.ItemDefinition> items, List<ContentPlan.RecipeDefinition> recipes) {
        java.util.Map<String, ContentPlan.ItemDefinition> byKey = new java.util.HashMap<>();
        items.forEach(item -> byKey.put(item.key(), item));
        java.util.Map<String, ContentPlan.RecipeDefinition> recipesByKey = new java.util.HashMap<>();
        recipes.forEach(recipe -> recipesByKey.put(recipe.key(), recipe));
        return new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH, byKey, recipesByKey);
    }

    /** {@code A} is the custom item and {@code B} plain paper — both on the paper carrier. */
    private static ContentPlan.RecipeDefinition shaped(String key, ContentPlan.ItemDefinition item, String... shape) {
        return new ContentPlan.ShapedRecipeDefinition(key, item.key(), 1, null, List.of(shape), java.util.Map.of(
            'A', new ContentPlan.ContentIngredient(item.key(), 1),
            'B', new ContentPlan.MaterialIngredient("minecraft:paper", 1)));
    }

    private static ContentPlan.RecipeDefinition cooking(
        String key,
        ContentPlan.ItemDefinition item,
        ContentPlan.CookingStation station
    ) {
        return new ContentPlan.CookingRecipeDefinition(key, item.key(), 1, null, station,
            new ContentPlan.ContentIngredient(item.key(), 1), 0, 200);
    }

    private static ContentPlan.RecipeDefinition stonecutting(String key, ContentPlan.ItemDefinition item, String permission) {
        return new ContentPlan.StonecuttingRecipeDefinition(key, item.key(), 1, permission,
            new ContentPlan.ContentIngredient(item.key(), 1));
    }

    private static ContentPlan.ItemDefinition withCapability(
        ContentPlan.ItemDefinition item,
        ContentPlan.CapabilityDefinition capability
    ) {
        return new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(),
            item.components(), List.of(capability), item.persistentData(), item.interactionBindings());
    }

    /** The listener reads only the recipe's key; the registered shape is not what is under test. */
    private static Recipe recipe(String key) {
        return new ShapelessRecipe(key(key), new ItemStack(Material.PAPER)).addIngredient(Material.PAPER);
    }

    private static StonecuttingRecipe cutting(String key) {
        return new StonecuttingRecipe(key(key), new ItemStack(Material.PAPER), Material.PAPER);
    }

    private static NamespacedKey key(String key) {
        return java.util.Objects.requireNonNull(NamespacedKey.fromString(key));
    }

    /** Places each (slot, stack) pair into an otherwise empty 3×3 grid. */
    private static ItemStack[] grid(Object... slotsAndStacks) {
        ItemStack[] matrix = new ItemStack[9];
        for (int index = 0; index < slotsAndStacks.length; index += 2) {
            matrix[(Integer) slotsAndStacks[index]] = (ItemStack) slotsAndStacks[index + 1];
        }
        return matrix;
    }

    /** Only the substitution flag matters here; every other field keeps its native default. */
    private static ContentPlan.VanillaPolicyCapability substitutionAllowed() {
        return new ContentPlan.VanillaPolicyCapability(
            "theatron:vanilla-policy", true, false, false, true, false, false, false, java.util.Set.of());
    }

    private static ContentPlan.ItemDefinition sword(ContentPlan plan) {
        return java.util.Objects.requireNonNull(plan.items().get("theatron:lightning_sword"));
    }

    /** Re-declares the fixture item with an explicit vanilla-substitution opt-in. */
    private static ContentPlan withVanillaSubstitution(ContentPlan plan) {
        ContentPlan.ItemDefinition original = sword(plan);
        List<ContentPlan.CapabilityDefinition> capabilities = new java.util.ArrayList<>(original.capabilities());
        capabilities.add(substitutionAllowed());
        ContentPlan.ItemDefinition opted = new ContentPlan.ItemDefinition(
            original.key(), original.carrierMaterial(), original.presentation(), original.components(),
            capabilities, original.persistentData(), original.interactionBindings());
        return new ContentPlan(plan.acquiredDeploymentId(), plan.presentationInputHash(),
            java.util.Map.of(opted.key(), opted), java.util.Map.of(), plan.interactionPrograms());
    }

    private static ShapelessRecipe ownedShapeless(ContentPlan plan) {
        ContentPlan.RecipeDefinition definition = java.util.Objects.requireNonNull(
            plan.recipes().get("theatron:lightning_sword_shapeless"));
        return new ShapelessRecipe(
            java.util.Objects.requireNonNull(NamespacedKey.fromString(definition.key())),
            new ItemStack(Material.PAPER)).addIngredient(Material.PAPER).addIngredient(Material.PAPER);
    }

    private static ItemStack[] matrix(ItemStack... stacks) {
        ItemStack[] matrix = new ItemStack[9];
        System.arraycopy(stacks, 0, matrix, 0, stacks.length);
        return matrix;
    }
}
