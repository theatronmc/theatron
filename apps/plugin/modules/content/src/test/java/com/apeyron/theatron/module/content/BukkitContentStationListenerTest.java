package com.apeyron.theatron.module.content;

import org.bukkit.Material;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The vanilla-policy decision against stacks from the real item factory.
 *
 * <p>Two boundaries this suite cannot cross. MockBukkit has no anvil, grindstone or smithing
 * inventory to construct, so the decision is exercised directly and the event wiring is proven by
 * reflection instead. And MockBukkit invokes handlers directly, so it never honours
 * {@code ignoreCancelled} — asserting it behaviourally would prove nothing, which is why the
 * annotation itself is asserted, mirroring the region suite.
 */
final class BukkitContentStationListenerTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void everyHandlerRespectsAnAlreadyCancelledEvent() throws Exception {
        for (var method : BukkitContentStationListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler == null) continue;
            assertTrue(handler.ignoreCancelled(),
                method.getName() + " must not resurrect an operation another plugin denied");
        }
    }

    @Test
    void theMiscPolicyHandlersActAtHighestAndNoHandlerMutatesAtMonitor() {
        var priorities = new java.util.HashMap<String, EventPriority>();
        for (var method : BukkitContentStationListener.class.getDeclaredMethods()) {
            EventHandler handler = method.getAnnotation(EventHandler.class);
            if (handler == null) continue;
            // Every handler here cancels, denies or changes the world; MONITOR is for observers only.
            assertNotEquals(EventPriority.MONITOR, handler.priority(), method.getName() + " must not act at MONITOR");
            priorities.put(method.getName(), handler.priority());
        }
        // Ticket 17: stripping, composting and piglin neutrality act after protection plugins at HIGH.
        for (String name : List.of("onStripLog", "onCompost", "onPiglinAggro"))
            assertEquals(EventPriority.HIGHEST, priorities.get(name), name);
    }

    @Test
    void anItemWithoutAPolicyKeepsEveryNativeBehaviour() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, sword(plan), 1);

        for (ContentPlan.VanillaTransformation transformation : ContentPlan.VanillaTransformation.values()) {
            assertFalse(listener.denies(transformation, granted, "Nuovo nome"),
                "installing the policy must change nothing until a Creator opts in");
        }
        assertFalse(listener.denies(ContentPlan.VanillaTransformation.ANVIL,
                new ItemStack(Material.PAPER), "Nuovo nome"),
            "a plain vanilla stack is never ours to deny");
    }

    @Test
    void aDeniedTransformationIsRefusedAndTheOthersAreNot() throws Exception {
        ContentPlan plan = planWithPolicy(policy(false, false, true,
            Set.of(ContentPlan.VanillaTransformation.GRINDSTONE)));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, plan.items().values().iterator().next(), 1);

        assertTrue(listener.denies(ContentPlan.VanillaTransformation.GRINDSTONE, granted, null));
        assertFalse(listener.denies(ContentPlan.VanillaTransformation.SMITHING, granted, null),
            "denying one station must not deny the rest");
        assertTrue(listener.deniesAny(ContentPlan.VanillaTransformation.GRINDSTONE,
                new ItemStack[] { null, new ItemStack(Material.PAPER), granted }),
            "a station refuses when any slot holds a denied stack");
    }

    @Test
    void preventingRenamingStillAllowsARepair() throws Exception {
        ContentPlan plan = planWithPolicy(policy(true, false, true, Set.of()));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, plan.items().values().iterator().next(), 1);

        assertTrue(listener.denies(ContentPlan.VanillaTransformation.ANVIL, granted, "Spada di Gabriele"),
            "a genuinely different typed name is a rename and is refused");
        assertFalse(listener.denies(ContentPlan.VanillaTransformation.ANVIL, granted, null),
            "a repair types no name at all");
        assertFalse(listener.denies(ContentPlan.VanillaTransformation.ANVIL, granted, "  "),
            "and neither does a blank one");

        var meta = granted.getItemMeta();
        String existing = net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer.plainText()
            .serialize(java.util.Objects.requireNonNull(meta.displayName()));
        assertFalse(listener.denies(ContentPlan.VanillaTransformation.ANVIL, granted, existing),
            "retyping the name it already has is a repair, not a rename");
    }

    @Test
    void aContainerIsRefusedAtEveryConsumingStationWhateverItsPolicySays() throws Exception {
        ContentPlan.ItemDefinition backpack = new ContentPlan.ItemDefinition(
            "theatron:satchel", "minecraft:paper", presentation(), List.of(),
            List.of(new ContentPlan.BackpackCapability("theatron:backpack", 3)), List.of());
        ContentPlan plan = new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH,
            java.util.Map.of(backpack.key(), backpack), java.util.Map.of());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack filled = factory.create(plan, backpack, 1);

        // Contents live in the store keyed by an id in persistent data, so a station that consumes
        // or replaces the stack orphans that record with no way back.
        assertTrue(listener.denies(ContentPlan.VanillaTransformation.GRINDSTONE, filled, null));
        assertTrue(listener.denies(ContentPlan.VanillaTransformation.SMITHING, filled, null));
        assertTrue(listener.denies(ContentPlan.VanillaTransformation.CRAFTING, filled, null));
        assertFalse(listener.denies(ContentPlan.VanillaTransformation.ANVIL, filled, null),
            "an anvil repair neither consumes nor replaces the stack, and identity survives a rename");
    }

    @Test
    void stripsALogWhenPolicyAllowsItAndDeniesTheNativeStripOnAVanillaAxeCarrier() throws Exception {
        ContentPlan.ItemDefinition axe = new ContentPlan.ItemDefinition(
            "theatron:barkstripper", "minecraft:wooden_axe", presentation(), List.of(),
            List.of(policy(false, false, true, true, false, false, Set.of())), List.of());
        ContentPlan plan = new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH,
            java.util.Map.of(axe.key(), axe), java.util.Map.of());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, axe, 1);

        assertEquals(Material.STRIPPED_OAK_LOG, BukkitContentStationListener.strippedLog(Material.OAK_LOG));
        assertNull(BukkitContentStationListener.strippedLog(Material.STONE),
            "a block outside the log/stem/wood family strips nothing");
        assertTrue(listener.stripsLog(granted));
        assertFalse(listener.stripsLog(new ItemStack(Material.DIAMOND_AXE)),
            "a plain vanilla stack is never ours to grant stripping to");

        var world = MockBukkit.getMock().addSimpleWorld("stripping");
        var block = world.getBlockAt(0, 64, 0);
        // MockBukkit 1.21.4 has no oriented log data; the axis case runs on the target that mocks it.
        var log = Material.OAK_LOG.createBlockData();
        boolean oriented = log instanceof org.bukkit.block.data.Orientable;
        if (oriented) ((org.bukkit.block.data.Orientable) log).setAxis(org.bukkit.Axis.X);
        block.setBlockData(log);
        var player = new DamageCountingPlayer(MockBukkit.getMock(), "Stripper");
        MockBukkit.getMock().addPlayer(player);
        player.getInventory().setItemInMainHand(granted);
        var event = new org.bukkit.event.player.PlayerInteractEvent(player,
            org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), block,
            org.bukkit.block.BlockFace.UP);

        listener.onStripLog(event);

        assertEquals(Material.STRIPPED_OAK_LOG, block.getType());
        if (oriented) assertEquals(org.bukkit.Axis.X, ((org.bukkit.block.data.Orientable) block.getBlockData()).getAxis(),
            "stripping keeps the log's axis; the reference stands it upright");
        assertEquals(org.bukkit.event.Event.Result.DENY, event.useItemInHand(),
            "denies the native strip so a vanilla axe carrier cannot also strip and damage the block a second time");
        assertEquals(java.util.List.of(1), player.damage, "one point of durability, through the native damage path");
    }

    @Test
    void stripsNothingWhenProtectionRefusesTheBlockChangeOrItemUseIsAlreadyDenied() throws Exception {
        ContentPlan.ItemDefinition axe = new ContentPlan.ItemDefinition(
            "theatron:barkstripper", "minecraft:wooden_axe", presentation(), List.of(),
            List.of(policy(false, false, true, true, false, false, Set.of())), List.of());
        ContentPlan plan = new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH,
            java.util.Map.of(axe.key(), axe), java.util.Map.of());
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        var world = MockBukkit.getMock().addSimpleWorld("protected-stripping");
        var player = new DamageCountingPlayer(MockBukkit.getMock(), "Refused");
        MockBukkit.getMock().addPlayer(player);
        player.getInventory().setItemInMainHand(factory.create(plan, axe, 1));

        var block = world.getBlockAt(0, 64, 0);
        block.setType(Material.OAK_LOG);
        var protection = new org.bukkit.event.Listener() {
            @org.bukkit.event.EventHandler public void on(org.bukkit.event.entity.EntityChangeBlockEvent change) { change.setCancelled(true); }
        };
        MockBukkit.getMock().getPluginManager().registerEvents(protection, MockBukkit.createMockPlugin());
        var protectedEvent = new org.bukkit.event.player.PlayerInteractEvent(player,
            org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), block,
            org.bukkit.block.BlockFace.UP);
        listener.onStripLog(protectedEvent);
        assertEquals(Material.OAK_LOG, block.getType(), "a protection refusal of the block change strips nothing");
        assertEquals(org.bukkit.event.Event.Result.DEFAULT, protectedEvent.useItemInHand());
        org.bukkit.event.HandlerList.unregisterAll(protection);

        var denied = new org.bukkit.event.player.PlayerInteractEvent(player,
            org.bukkit.event.block.Action.RIGHT_CLICK_BLOCK, player.getInventory().getItemInMainHand(), block,
            org.bukkit.block.BlockFace.UP);
        denied.setUseItemInHand(org.bukkit.event.Event.Result.DENY);
        listener.onStripLog(denied);
        assertEquals(Material.OAK_LOG, block.getType(), "another plugin's item-use refusal is never overridden");
        assertTrue(player.damage.isEmpty(), "no refusal costs durability");
    }

    @Test
    void piglinNeutralityChecksBothHandsAndEveryArmourSlotWithoutNeedingAPiglin() throws Exception {
        ContentPlan plan = planWithPolicy(policy(false, false, true, false, false, true, Set.of()));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, plan.items().values().iterator().next(), 1);
        var player = MockBukkit.getMock().addPlayer();
        assertFalse(listener.neutralToPiglins(player), "an unequipped player is still a target");

        java.util.List<java.util.function.Consumer<ItemStack>> slots = java.util.List.of(
            player.getInventory()::setItemInMainHand, player.getInventory()::setItemInOffHand,
            player.getInventory()::setHelmet, player.getInventory()::setChestplate,
            player.getInventory()::setLeggings, player.getInventory()::setBoots);
        for (var slot : slots) {
            slot.accept(granted);
            assertTrue(listener.neutralToPiglins(player));
            slot.accept(null);
            assertFalse(listener.neutralToPiglins(player));
        }
        player.getInventory().setHelmet(new ItemStack(Material.GOLDEN_HELMET));
        assertFalse(listener.neutralToPiglins(player), "a plain vanilla stack grants nothing");
    }

    private static final class DamageCountingPlayer extends org.mockbukkit.mockbukkit.entity.PlayerMock {
        private final java.util.List<Integer> damage = new java.util.ArrayList<>();

        private DamageCountingPlayer(org.mockbukkit.mockbukkit.ServerMock server, String name) { super(server, name); }

        @Override public ItemStack damageItemStack(ItemStack stack, int amount) {
            damage.add(amount);
            return stack;
        }
    }

    @Test
    void compostsOnlyOnAComposterAndOnlyWhenPolicyAllowsIt() throws Exception {
        ContentPlan plan = planWithPolicy(policy(false, false, true, false, true, false, Set.of()));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, plan.items().values().iterator().next(), 1);

        assertTrue(listener.compostsOnInteract(granted, Material.COMPOSTER));
        assertFalse(listener.compostsOnInteract(granted, Material.CAULDRON),
            "compostable is scoped to a composter block, not every levelled block");
        assertFalse(listener.compostsOnInteract(new ItemStack(Material.WHEAT), Material.COMPOSTER),
            "a plain vanilla stack is never ours to grant composting to");
    }

    @Test
    void compostedLevelAdvancesOnlyOnASuccessfulRollBelowTheMaximum() {
        assertEquals(4, BukkitContentStationListener.compostedLevel(3, 8, true));
        assertEquals(3, BukkitContentStationListener.compostedLevel(3, 8, false),
            "a failed roll leaves the level unchanged");
        assertEquals(8, BukkitContentStationListener.compostedLevel(8, 8, true),
            "an already-full composter cannot advance further even on a successful roll");
    }

    @Test
    void piglinsIgnoreAPlayerWearingOrHoldingAQualifiedItemInAnySlot() throws Exception {
        ContentPlan plan = planWithPolicy(policy(false, false, true, false, false, true, Set.of()));
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);
        ItemStack granted = factory.create(plan, plan.items().values().iterator().next(), 1);

        assertTrue(listener.grantsPiglinNeutrality(granted));
        assertFalse(listener.grantsPiglinNeutrality(new ItemStack(Material.GOLDEN_HELMET)),
            "a plain vanilla stack is never ours to grant neutrality to");

        var world = MockBukkit.getMock().addSimpleWorld("piglins");
        var player = MockBukkit.getMock().addPlayer();
        var piglin = world.spawn(new org.bukkit.Location(world, 0, 64, 0), org.bukkit.entity.Piglin.class);
        player.getInventory().setHelmet(granted);
        var event = new org.bukkit.event.entity.EntityTargetLivingEntityEvent(piglin, player,
            org.bukkit.event.entity.EntityTargetEvent.TargetReason.CLOSEST_PLAYER);

        listener.onPiglinAggro(event);

        assertTrue(event.isCancelled(), "any of the six equipment slots grants neutrality, matching the reference's sweep");
    }

    @Test
    void piglinsStillTargetAPlayerWithNoQualifiedEquipment() throws Exception {
        ContentPlan plan = ContentRuntimeFixture.plan();
        ContentItemFactory factory = StatefulContentFixture.paperItems();
        BukkitContentStationListener listener = new BukkitContentStationListener(plan, factory);

        var world = MockBukkit.getMock().addSimpleWorld("piglins-unequipped");
        var player = MockBukkit.getMock().addPlayer();
        var piglin = world.spawn(new org.bukkit.Location(world, 0, 64, 0), org.bukkit.entity.Piglin.class);
        var event = new org.bukkit.event.entity.EntityTargetLivingEntityEvent(piglin, player,
            org.bukkit.event.entity.EntityTargetEvent.TargetReason.CLOSEST_PLAYER);

        listener.onPiglinAggro(event);

        assertFalse(event.isCancelled());
        assertFalse(listener.grantsPiglinNeutrality(null),
            "an empty equipment slot (a null or air stack) is never ours to grant neutrality to");
    }

    private static ContentPlan.VanillaPolicyCapability policy(
        boolean preventRenaming,
        boolean disableVanillaInteractions,
        boolean breaksFromCactus,
        Set<ContentPlan.VanillaTransformation> denied
    ) {
        return policy(preventRenaming, disableVanillaInteractions, breaksFromCactus, false, false, false, denied);
    }

    private static ContentPlan.VanillaPolicyCapability policy(
        boolean preventRenaming,
        boolean disableVanillaInteractions,
        boolean breaksFromCactus,
        boolean canStripLogs,
        boolean compostable,
        boolean piglinsIgnoreWhenEquipped,
        Set<ContentPlan.VanillaTransformation> denied
    ) {
        return new ContentPlan.VanillaPolicyCapability("theatron:vanilla-policy", false,
            preventRenaming, disableVanillaInteractions, breaksFromCactus,
            canStripLogs, compostable, piglinsIgnoreWhenEquipped, denied);
    }

    private static ContentPlan planWithPolicy(ContentPlan.VanillaPolicyCapability policy) throws Exception {
        ContentPlan.ItemDefinition item = new ContentPlan.ItemDefinition(
            "theatron:policed", "minecraft:paper", presentation(), List.of(), List.of(policy), List.of());
        return new ContentPlan(ContentRuntimeFixture.PRESENTATION_HASH,
            java.util.Map.of(item.key(), item), java.util.Map.of());
    }

    private static ContentPlan.Presentation presentation() throws Exception {
        return sword(ContentRuntimeFixture.plan()).presentation();
    }

    private static ContentPlan.ItemDefinition sword(ContentPlan plan) {
        return java.util.Objects.requireNonNull(plan.items().get("theatron:lightning_sword"));
    }
}
