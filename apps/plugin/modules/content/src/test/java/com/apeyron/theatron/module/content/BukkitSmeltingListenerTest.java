package com.apeyron.theatron.module.content;

import org.bukkit.Location;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Item;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.HandlerList;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockDropItemEvent;
import org.bukkit.event.inventory.FurnaceSmeltEvent;
import org.bukkit.inventory.BlastingRecipe;
import org.bukkit.inventory.CookingRecipe;
import org.bukkit.inventory.FurnaceRecipe;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.Recipe;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Automatic smelting against Paper's drop sequence. MockBukkit's {@code Player#breakBlock} raises the
 * break event and clears the block but computes no drops and raises no {@link BlockDropItemEvent}, so
 * {@link #mine} performs Paper's order itself: the break event, durability, then the drop event over
 * entities that Paper adds to the world only when that event ends uncancelled.
 */
final class BukkitSmeltingListenerTest {
    private static final String SWORD = "theatron:lightning_sword";

    private ServerMock server;
    private Plugin plugin;
    private World world;
    private PlayerMock player;
    private final List<Recipe> recipes = new ArrayList<>();
    private final ContentItemFactory items = StatefulContentFixture.paperItems();

    @BeforeEach void start() {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin();
        world = server.addSimpleWorld("smelting");
        player = server.addPlayer();
        recipes.clear();
        // As on a real server, each raw ore cooks at the furnace and the blast furnace alike; smelting is a furnace.
        recipes.add(new FurnaceRecipe(key("minecraft:iron_ingot"), new ItemStack(Material.IRON_INGOT), Material.RAW_IRON, 0.7f, 200));
        recipes.add(new BlastingRecipe(key("minecraft:copper_ingot_from_blasting_raw_copper"), new ItemStack(Material.COPPER_INGOT), Material.RAW_COPPER, 0.7f, 100));
        recipes.add(new FurnaceRecipe(key("minecraft:copper_ingot_from_smelting_raw_copper"), new ItemStack(Material.COPPER_INGOT), Material.RAW_COPPER, 0.7f, 200));
        recipes.add(vanillaGold());
        recipes.add(new FurnaceRecipe(key("minecraft:stone"), new ItemStack(Material.STONE), Material.COBBLESTONE, 0.1f, 200));
        recipes.add(new FurnaceRecipe(key("minecraft:smooth_stone"), new ItemStack(Material.SMOOTH_STONE), Material.STONE, 0.1f, 200));
    }

    @AfterEach void stop() { MockBukkit.unmock(); }

    @Test void aSmeltingToolCooksEachFinalDropOnceAndKeepsItsQuantity() throws Exception {
        ContentPlan plan = smelting(List.of());
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));

        List<ItemStack> dropped = mine(block(0, Material.IRON_ORE), () -> {},
            new ItemStack(Material.RAW_IRON, 2), new ItemStack(Material.RAW_COPPER, 5),
            new ItemStack(Material.COBBLESTONE), new ItemStack(Material.DIRT, 3));

        // Stone is not smelted again into smooth stone, and dirt has no recipe; each drop stays one entity.
        assertEquals(Map.of(Material.IRON_INGOT, 2, Material.COPPER_INGOT, 5, Material.STONE, 1, Material.DIRT, 3), totals(dropped));
        assertEquals(4, dropped.size());
    }

    @Test void aToolWithoutTheCapabilityLeavesDropsAlone() throws Exception {
        listen(smelting(List.of()));
        player.getInventory().setItemInMainHand(new ItemStack(Material.IRON_PICKAXE));
        assertEquals(Map.of(Material.RAW_IRON, 1), totals(mine(block(0, Material.IRON_ORE), () -> {}, new ItemStack(Material.RAW_IRON))));

        player.getInventory().setItemInMainHand(null);
        assertEquals(Map.of(Material.RAW_IRON, 2), totals(mine(block(1, Material.IRON_ORE), () -> {}, new ItemStack(Material.RAW_IRON))),
            "nor does a bare hand");
    }

    @Test void aBreakCancelledAfterTheReferencesPriorityDropsNothingAndLeavesNoClaim() throws Exception {
        ContentPlan plan = smelting(List.of());
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));
        // The reference smelts and drops at NORMAL; a protection plugin deciding at HIGHEST then duplicates.
        Listener protection = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void deny(BlockBreakEvent event) { event.setCancelled(true); }
        };
        server.getPluginManager().registerEvents(protection, plugin);
        Block ore = block(0, Material.IRON_ORE);
        assertTrue(mine(ore, () -> {}, new ItemStack(Material.RAW_IRON)).isEmpty());
        assertEquals(Material.IRON_ORE, ore.getType());
        HandlerList.unregisterAll(protection);

        // A drop event for that block without a break of its own (another plugin's) is not the tool's.
        assertEquals(Map.of(Material.RAW_IRON, 1), totals(drop(ore, ore.getState(), new ItemStack(Material.RAW_IRON))));
    }

    @Test void dropsCancelledAfterSmeltingDropNeitherTheRawNorTheCookedStack() throws Exception {
        // Three units at 64 results each hold more than one stack of the result, whatever its size.
        ContentPlan plan = smelting(List.of(new ContentPlan.CookingRecipeDefinition("theatron:gold_to_sword", SWORD, 64, null,
            ContentPlan.CookingStation.FURNACE, new ContentPlan.MaterialIngredient("minecraft:raw_gold", 1), 0, 200)));
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));
        Listener collector = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST) public void cancel(BlockDropItemEvent event) { event.setCancelled(true); }
        };
        server.getPluginManager().registerEvents(collector, plugin);
        assertTrue(mine(block(0, Material.GOLD_ORE), () -> {}, new ItemStack(Material.RAW_GOLD, 3)).isEmpty(),
            "a later cancellation takes the cooked stack with it and releases the overflow");
        HandlerList.unregisterAll(collector);

        List<ItemStack> dropped = mine(block(1, Material.GOLD_ORE), () -> {}, new ItemStack(Material.RAW_GOLD, 3));
        int maximum = tool(plan).getMaxStackSize();
        assertEquals((192 + maximum - 1) / maximum, dropped.size(),
            "one stack in place and the rest as overflow, none left over from the cancelled break");
        assertTrue(dropped.size() > 1);
        assertEquals(192, dropped.stream().mapToInt(ItemStack::getAmount).sum(), "the quantity is kept");
        for (ItemStack stack : dropped) assertEquals(SWORD, items.itemKey(stack), "our recipe's result, not the server's gold ingot");
    }

    @Test void aToolThatBreaksOnItsLastBlockStillSmeltsThatBlock() throws Exception {
        ContentPlan plan = smelting(List.of());
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));

        // Paper charges durability between the break event and the drop event; the tool is gone by then.
        List<ItemStack> dropped = mine(block(0, Material.IRON_ORE),
            () -> player.getInventory().setItemInMainHand(null), new ItemStack(Material.RAW_IRON));

        assertEquals(Map.of(Material.IRON_INGOT, 1), totals(dropped));
    }

    @Test void eachBreakIsSmeltedAtMostOnceAndOnlyAtItsOwnBlock() throws Exception {
        ContentPlan plan = smelting(List.of());
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));
        Block first = block(0, Material.IRON_ORE);
        BlockState state = first.getState();
        assertEquals(Map.of(Material.IRON_INGOT, 1), totals(mine(first, () -> {}, new ItemStack(Material.RAW_IRON))));
        assertEquals(Map.of(Material.IRON_INGOT, 1, Material.RAW_IRON, 1), totals(drop(first, state, new ItemStack(Material.RAW_IRON))),
            "a second drop event for the same break finds its claim spent");

        // A break with drops disabled raises no drop event and leaves no claim behind.
        Block second = block(1, Material.IRON_ORE);
        Listener noDrops = new Listener() {
            @EventHandler public void disable(BlockBreakEvent event) { event.setDropItems(false); }
        };
        server.getPluginManager().registerEvents(noDrops, plugin);
        assertEquals(Map.of(Material.IRON_INGOT, 1, Material.RAW_IRON, 1), totals(mine(second, () -> {}, new ItemStack(Material.RAW_IRON))));
        HandlerList.unregisterAll(noDrops);
        assertEquals(Map.of(Material.IRON_INGOT, 1, Material.RAW_IRON, 2),
            totals(drop(second, second.getState(), new ItemStack(Material.RAW_IRON))));

        // A claim belongs to its block: drops reported at another block are not the break's.
        BlockBreakEvent broken = new BlockBreakEvent(block(2, Material.IRON_ORE), player);
        server.getPluginManager().callEvent(broken);
        Block elsewhere = block(3, Material.IRON_ORE);
        assertEquals(Map.of(Material.IRON_INGOT, 1, Material.RAW_IRON, 3),
            totals(drop(elsewhere, elsewhere.getState(), new ItemStack(Material.RAW_IRON))));
    }

    @Test void gatedRecipesAndBlockEntityContentsAreNeverSmelted() throws Exception {
        ContentPlan plan = smelting(List.of(new ContentPlan.CookingRecipeDefinition("theatron:gated_gold", SWORD, 1,
            "theatron.recipe.gated", ContentPlan.CookingStation.FURNACE, new ContentPlan.MaterialIngredient("minecraft:raw_gold", 1), 0, 200)));
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));
        player.setOp(true);
        assertEquals(Map.of(Material.RAW_GOLD, 1), totals(mine(block(0, Material.GOLD_ORE), () -> {}, new ItemStack(Material.RAW_GOLD))),
            "a permission is a station rule the stations and smelting share, whoever breaks the block, and the "
                + "refused recipe is not passed over for the server's gold ingot");
        // A furnace refuses the same raw gold, whichever of the two recipes Paper picked for it.
        BukkitContentCraftListener furnace = new BukkitContentCraftListener(plan, items, recipes);
        for (CookingRecipe<?> chosen : List.<CookingRecipe<?>>of(vanillaGold(),
                new FurnaceRecipe(key("theatron:gated_gold"), tool(plan), Material.RAW_GOLD, 0, 200))) {
            FurnaceSmeltEvent cook = new FurnaceSmeltEvent(block(2, Material.FURNACE), new ItemStack(Material.RAW_GOLD, 4),
                chosen.getResult(), chosen);
            furnace.onCook(cook);
            assertTrue(cook.isCancelled(), chosen.getKey() + " cooks nothing either");
        }

        // A chest's contents spill with its drops; they are not mining output.
        assertEquals(Map.of(Material.RAW_GOLD, 1, Material.RAW_IRON, 1, Material.CHEST, 1),
            totals(mine(block(1, Material.CHEST), () -> {}, new ItemStack(Material.CHEST), new ItemStack(Material.RAW_IRON))));
    }

    @Test void theHandlersDecideAtTheirOwnPriorities() throws Exception {
        // MockBukkit never honours ignoreCancelled, so the declaration is asserted here and the handlers
        // check cancellation themselves.
        var onBreak = BukkitSmeltingListener.class.getMethod("onBreak", BlockBreakEvent.class).getAnnotation(EventHandler.class);
        var onDrops = BukkitSmeltingListener.class.getMethod("onDrops", BlockDropItemEvent.class).getAnnotation(EventHandler.class);
        var onDropped = BukkitSmeltingListener.class.getMethod("onDropped", BlockDropItemEvent.class).getAnnotation(EventHandler.class);
        assertEquals(EventPriority.MONITOR, onBreak.priority());
        assertFalse(onBreak.ignoreCancelled(), "a refused break must clear the claim");
        assertEquals(EventPriority.HIGH, onDrops.priority());
        assertTrue(onDrops.ignoreCancelled());
        assertEquals(EventPriority.MONITOR, onDropped.priority());
        assertFalse(onDropped.ignoreCancelled(), "a cancelled drop event must still release its overflow");

        ContentPlan plan = smelting(List.of());
        listen(plan);
        player.getInventory().setItemInMainHand(tool(plan));
        Listener early = new Listener() {
            @EventHandler(priority = EventPriority.LOW) public void cancel(BlockDropItemEvent event) { event.setCancelled(true); }
        };
        server.getPluginManager().registerEvents(early, plugin);
        assertTrue(mine(block(0, Material.IRON_ORE), () -> {}, new ItemStack(Material.RAW_IRON)).isEmpty());
        HandlerList.unregisterAll(early);
        Block ore = block(0, Material.IRON_ORE);
        assertEquals(Map.of(Material.RAW_IRON, 1), totals(drop(ore, ore.getState(), new ItemStack(Material.RAW_IRON))),
            "drops cancelled before HIGH end the break's claim at MONITOR");
    }

    private ContentPlan smelting(List<ContentPlan.RecipeDefinition> owned) throws Exception {
        ContentPlan source = StatefulContentFixture.plan(new ContentPlan.SmeltingCapability("theatron:smelting"));
        Map<String, ContentPlan.RecipeDefinition> byKey = new TreeMap<>();
        owned.forEach(recipe -> byKey.put(recipe.key(), recipe));
        return new ContentPlan(source.presentationInputHash(), source.items(), byKey);
    }

    private void listen(ContentPlan plan) {
        server.getPluginManager().registerEvents(new BukkitSmeltingListener(plan, items, recipes::iterator), plugin);
    }

    private ItemStack tool(ContentPlan plan) {
        return items.create(plan, plan.items().get(SWORD), 1);
    }

    private Block block(int x, Material material) {
        Block block = world.getBlockAt(x, 64, 0);
        block.setType(material);
        return block;
    }

    /** Paper's order: the break event, then durability ({@code afterBreak}), then the drop event. */
    private List<ItemStack> mine(Block block, Runnable afterBreak, ItemStack... drops) {
        BlockState state = block.getState();
        BlockBreakEvent broken = new BlockBreakEvent(block, player);
        server.getPluginManager().callEvent(broken);
        if (broken.isCancelled()) return dropped();
        block.setType(Material.AIR);
        afterBreak.run();
        return broken.isDropItems() ? drop(block, state, drops) : dropped();
    }

    /** The drop event over freshly spawned drops; Paper keeps them only if it ends uncancelled and listed. */
    private List<ItemStack> drop(Block block, BlockState state, ItemStack... drops) {
        Location centre = block.getLocation().add(0.5, 0.5, 0.5);
        List<Item> spawned = Arrays.stream(drops).map(stack -> world.dropItem(centre, stack)).toList();
        List<Item> listed = new ArrayList<>(spawned);
        BlockDropItemEvent event = new BlockDropItemEvent(block, state, player, listed);
        server.getPluginManager().callEvent(event);
        for (Item item : spawned) if (event.isCancelled() || !listed.contains(item)) item.remove();
        return dropped();
    }

    private List<ItemStack> dropped() {
        return world.getEntitiesByClass(Item.class).stream().filter(Entity::isValid).map(Item::getItemStack).toList();
    }

    private static Map<Material, Integer> totals(List<ItemStack> stacks) {
        Map<Material, Integer> totals = new TreeMap<>();
        for (ItemStack stack : stacks) totals.merge(stack.getType(), stack.getAmount(), Integer::sum);
        return totals;
    }

    private static FurnaceRecipe vanillaGold() {
        return new FurnaceRecipe(key("minecraft:gold_ingot_from_smelting_raw_gold"), new ItemStack(Material.GOLD_INGOT), Material.RAW_GOLD, 0.7f, 200);
    }

    private static NamespacedKey key(String key) {
        return java.util.Objects.requireNonNull(NamespacedKey.fromString(key));
    }
}
