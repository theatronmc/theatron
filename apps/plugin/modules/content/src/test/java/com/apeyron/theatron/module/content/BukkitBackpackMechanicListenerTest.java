package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemContainerContract;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.block.BlockFace;
import org.bukkit.event.HandlerList;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryType;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.bukkit.plugin.Plugin;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class BukkitBackpackMechanicListenerTest {
    private static final NamespacedKey BACKPACK_ID = new NamespacedKey("theatron", "backpack_id");
    private static final NamespacedKey BACKPACK_TOKEN = new NamespacedKey("theatron", "backpack_revision");
    private static Plugin plugin;

    @BeforeAll static void startServer() {
        MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronBackpackTest");
    }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void inventorySurvivesDeploymentListenerReplacementByPhysicalBackpackId() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 3));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        player.getInventory().setItemInOffHand(backpack);
        BukkitBackpackMechanicListener first = new BukkitBackpackMechanicListener(plan, items, store, new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);

        PlayerInteractEvent open = interact(player, backpack);
        first.onOpen(open);
        player.getOpenInventory().getTopInventory().setItem(4, new ItemStack(Material.DIAMOND, 3));

        assertTrue(open.isCancelled());
        assertEquals(27, player.getOpenInventory().getTopInventory().getSize());
        String backpackId = backpack.getItemMeta().getPersistentDataContainer().get(
            BACKPACK_ID, PersistentDataType.STRING);
        assertNotNull(backpackId);
        first.close();
        assertEquals("theatron:lightning_sword",
            store.load(java.util.UUID.fromString(backpackId)).itemKey());

        BukkitBackpackMechanicListener replacement = new BukkitBackpackMechanicListener(plan, items, store, new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        // The stack actually held, not the reference captured before the close: the close stamped the
        // held stack, and the captured one is exactly what a stale copy looks like.
        replacement.onOpen(interact(player, player.getInventory().getItemInOffHand()));

        ItemStack restored = player.getOpenInventory().getTopInventory().getItem(4);
        assertNotNull(restored);
        assertEquals(Material.DIAMOND, restored.getType());
        assertEquals(3, restored.getAmount());
        replacement.close();
    }

    @Test
    void corruptedStackedBackpackIsRejectedWithoutCreatingState() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 2);

        PlayerInteractEvent event = interact(player, backpack);
        listener.onOpen(event);

        assertTrue(event.isCancelled());
        assertNull(backpack.getItemMeta().getPersistentDataContainer().get(
            BACKPACK_ID, PersistentDataType.STRING));
        listener.close();
    }

    @Test
    void predictionCancelledAirInteractionStillOpensTheBackpack() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        player.getInventory().setItemInOffHand(backpack);
        MockBukkit.getMock().getPluginManager().registerEvents(listener, plugin);

        try {
            PlayerInteractEvent event = interact(player, backpack);
            event.setCancelled(true);
            MockBukkit.getMock().getPluginManager().callEvent(event);

            assertEquals(18, player.getOpenInventory().getTopInventory().getSize());
        } finally {
            HandlerList.unregisterAll(listener);
            listener.close();
        }
    }

    @Test
    void laterItemUseDenialPreventsBackpackOpening() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        var support = player.getWorld().getBlockAt(24, 63, 0);
        support.setType(Material.STONE);
        Listener denial = new Listener() {
            @EventHandler(priority = EventPriority.HIGHEST)
            public void deny(PlayerInteractEvent event) {
                event.setUseItemInHand(org.bukkit.event.Event.Result.DENY);
            }
        };

        MockBukkit.getMock().getPluginManager().registerEvents(denial, plugin);
        MockBukkit.getMock().getPluginManager().registerEvents(listener, plugin);
        try {
            MockBukkit.getMock().getPluginManager().callEvent(new PlayerInteractEvent(
                player, Action.RIGHT_CLICK_BLOCK, backpack, support, BlockFace.UP, EquipmentSlot.HAND));
        } finally {
            HandlerList.unregisterAll(listener);
            HandlerList.unregisterAll(denial);
            listener.close();
        }

        assertNull(backpack.getItemMeta().getPersistentDataContainer().get(
            BACKPACK_ID, PersistentDataType.STRING));
    }

    @Test
    void everyGestureThatCanCarryABackpackIntoItsOwnViewIsRefused() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        player.getInventory().setItem(3, backpack);
        listener.onOpen(interact(player, items.create(plan.items().get("theatron:lightning_sword"), 1)));

        // Number key: the carried stack is named only by the hotbar button, never by the clicked slot.
        InventoryClickEvent numberKey = new InventoryClickEvent(
            player.getOpenInventory(), InventoryType.SlotType.CONTAINER, 0,
            ClickType.NUMBER_KEY, InventoryAction.HOTBAR_SWAP, 3);
        listener.onClick(numberKey);
        assertTrue(numberKey.isCancelled(), "a hotbar swap must not carry a backpack inside");

        // Shift-click: the carried stack is the clicked one.
        InventoryClickEvent shift = new InventoryClickEvent(
            player.getOpenInventory(), InventoryType.SlotType.CONTAINER, 30,
            ClickType.SHIFT_LEFT, InventoryAction.MOVE_TO_OTHER_INVENTORY);
        player.getOpenInventory().setItem(30, backpack);
        listener.onClick(shift);
        assertTrue(shift.isCancelled(), "a shift-click must not carry a backpack inside");

        // Double-click collect gathers only stacks similar to the cursor, so the cursor is what matters.
        player.getOpenInventory().setItem(30, null);
        player.setItemOnCursor(backpack.clone());
        InventoryClickEvent collectBackpack = new InventoryClickEvent(
            player.getOpenInventory(), InventoryType.SlotType.CONTAINER, 0,
            ClickType.DOUBLE_CLICK, InventoryAction.COLLECT_TO_CURSOR);
        listener.onClick(collectBackpack);
        assertTrue(collectBackpack.isCancelled(), "a collect with a backpack on the cursor is refused");

        player.setItemOnCursor(new ItemStack(Material.STONE, 1));
        InventoryClickEvent collect = new InventoryClickEvent(
            player.getOpenInventory(), InventoryType.SlotType.CONTAINER, 0,
            ClickType.DOUBLE_CLICK, InventoryAction.COLLECT_TO_CURSOR);
        listener.onClick(collect);
        assertFalse(collect.isCancelled(),
            "an ordinary collect is allowed even with a backpack elsewhere in the view: it cannot gather one");

        player.setItemOnCursor(null);
        listener.close();
    }

    @Test
    void aDragThatWouldDepositABackpackIsRefused() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        listener.onOpen(interact(player, items.create(plan.items().get("theatron:lightning_sword"), 1)));

        var dragged = new java.util.HashMap<Integer, ItemStack>();
        dragged.put(0, backpack);
        InventoryDragEvent drag = new InventoryDragEvent(
            player.getOpenInventory(), null, backpack, false, dragged);
        listener.onDrag(drag);

        assertTrue(drag.isCancelled(), "a drag distributing a backpack into the view is refused");
        listener.close();
    }

    @Test
    void offhandSwapCannotMoveABackpackIntoItsOwnInventory() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        player.getInventory().setItemInOffHand(backpack);
        listener.onOpen(interact(player, backpack));
        InventoryClickEvent swap = new InventoryClickEvent(
            player.getOpenInventory(), InventoryType.SlotType.CONTAINER, 0,
            ClickType.SWAP_OFFHAND, InventoryAction.HOTBAR_SWAP);

        listener.onClick(swap);

        assertTrue(swap.isCancelled());
        listener.close();
    }

    @Test
    void failedSaveRetainsSessionOwnershipForCleanupRetry() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore durable = new StatefulContentFixture.MemoryBackpackStore();
        ContentBackpackStateStore failOnce = new ContentBackpackStateStore() {
            private boolean failed;

            @Override public BackpackState load(UUID backpackId) {
                return durable.load(backpackId);
            }

            @Override public long save(UUID backpackId, String itemKey, ItemStack[] contents, int rows) {
                if (!failed) {
                    failed = true;
                    throw new IllegalStateException("store unavailable");
                }
                return durable.save(backpackId, itemKey, contents, rows);
            }

            @Override public void quarantineConflict(UUID backpackId, String context) {
                durable.quarantineConflict(backpackId, context);
            }

            @Override public java.util.concurrent.CompletionStage<Void> markDirty(
                UUID backpackId, String itemKey, UUID viewer, long admittedRevision) {
                return durable.markDirty(backpackId, itemKey, viewer, admittedRevision);
            }

            @Override public void clearDirtyWhenDurable(UUID backpackId, long closingRevision) {
                durable.clearDirtyWhenDurable(backpackId, closingRevision);
            }

            @Override public void abandonDirty(UUID backpackId) {
                durable.abandonDirty(backpackId);
            }
        };
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, failOnce, new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(plan.items().get("theatron:lightning_sword"), 1);
        player.getInventory().setItemInOffHand(backpack);
        listener.onOpen(interact(player, backpack));
        player.getOpenInventory().getTopInventory().setItem(2, new ItemStack(Material.EMERALD, 4));
        UUID backpackId = UUID.fromString(backpack.getItemMeta()
            .getPersistentDataContainer().get(BACKPACK_ID, PersistentDataType.STRING));

        assertThrows(IllegalStateException.class, listener::close);
        assertNull(durable.load(backpackId));

        listener.close();

        ContentBackpackStateStore.BackpackState saved = durable.load(backpackId);
        assertNotNull(saved);
        assertEquals(Material.EMERALD, saved.contents()[2].getType());
        assertEquals(4, saved.contents()[2].getAmount());
    }

    @Test
    void rowShrinkKeepsTheGrantedCapacityAndLosesNothing() throws Exception {
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentPlan large = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 6));
        PlayerMock player = MockBukkit.getMock().addPlayer();
        ItemStack backpack = items.create(large.items().get("theatron:lightning_sword"), 1);
        player.getInventory().setItemInOffHand(backpack);
        BukkitBackpackMechanicListener original = new BukkitBackpackMechanicListener(large, items, store, new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        original.onOpen(interact(player, backpack));
        player.getOpenInventory().getTopInventory().setItem(40, new ItemStack(Material.NETHERITE_INGOT, 2));
        UUID backpackId = UUID.fromString(backpack.getItemMeta()
            .getPersistentDataContainer().get(BACKPACK_ID, PersistentDataType.STRING));
        original.close();

        ContentPlan smaller = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 3));
        BukkitBackpackMechanicListener replacement = new BukkitBackpackMechanicListener(smaller, items, store, new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        replacement.onOpen(interact(player, player.getInventory().getItemInOffHand()));
        // Sprint 132: an existing instance keeps its grant-time capacity. It used to refuse to open
        // after a shrink; it now opens at the six rows it was granted, so nothing is locked away either.
        assertEquals(54, player.getOpenInventory().getTopInventory().getSize());
        assertEquals(Material.NETHERITE_INGOT, player.getOpenInventory().getTopInventory().getItem(40).getType());
        replacement.close();

        ContentBackpackStateStore.BackpackState preserved = store.load(backpackId);
        assertEquals(54, preserved.contents().length);
        assertEquals(Material.NETHERITE_INGOT, preserved.contents()[40].getType());
        assertEquals(2, preserved.contents()[40].getAmount());
    }

    @Test
    void aCopyTakenBeforeTheLastCloseIsQuarantinedInsteadOfOpeningTwice() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock owner = MockBukkit.getMock().addPlayer();
        owner.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));

        openHeld(listener, owner);
        owner.getOpenInventory().getTopInventory().setItem(0, new ItemStack(Material.DIAMOND, 4));
        closeView(listener, owner);
        ItemStack copy = owner.getInventory().getItemInOffHand().clone();
        openHeld(listener, owner);
        closeView(listener, owner);
        UUID id = UUID.fromString(copy.getItemMeta().getPersistentDataContainer()
            .get(BACKPACK_ID, PersistentDataType.STRING));

        PlayerMock taker = MockBukkit.getMock().addPlayer();
        taker.getInventory().setItemInOffHand(copy);
        PlayerInteractEvent stale = interact(taker, copy);
        listener.onOpen(stale);

        assertTrue(stale.isCancelled());
        assertNull(sessions.of(taker.getUniqueId()), "the stale copy opens nothing");
        assertTrue(store.quarantined(id), "and the container is withdrawn rather than opened twice");
        openHeld(listener, owner);
        assertNull(sessions.of(owner.getUniqueId()),
            "which copy is genuine cannot be told apart, so neither reopens it");
    }

    @Test
    void evenACopyTakenDuringTheFirstSessionIsQuarantined() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock owner = MockBukkit.getMock().addPlayer();
        owner.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));

        openHeld(listener, owner);
        ItemStack unstamped = owner.getInventory().getItemInOffHand().clone();
        closeView(listener, owner);

        PlayerMock taker = MockBukkit.getMock().addPlayer();
        taker.getInventory().setItemInOffHand(unstamped);
        listener.onOpen(interact(taker, unstamped));
        assertNull(sessions.of(taker.getUniqueId()),
            "a record exists, so an unstamped stack is a copy rather than a new backpack");
    }

    @Test
    void contentsTravelWithThePhysicalInstanceToAnotherPlayer() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock giver = MockBukkit.getMock().addPlayer();
        giver.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));
        openHeld(listener, giver);
        giver.getOpenInventory().getTopInventory().setItem(3, new ItemStack(Material.EMERALD, 9));
        closeView(listener, giver);

        ItemStack handed = giver.getInventory().getItemInOffHand();
        giver.getInventory().setItemInOffHand(null);
        PlayerMock receiver = MockBukkit.getMock().addPlayer();
        receiver.getInventory().setItemInOffHand(handed);
        openHeld(listener, receiver);

        ItemStack received = receiver.getOpenInventory().getTopInventory().getItem(3);
        assertNotNull(received, "handing the stack over hands over its contents");
        assertEquals(Material.EMERALD, received.getType());
        assertEquals(9, received.getAmount());
        closeView(listener, receiver);
    }

    @Test
    void anExistingInstanceKeepsTheCapacityItWasGranted() throws Exception {
        ContentPlan roomy = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 3));
        ContentPlan cramped = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 1));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener before = new BukkitBackpackMechanicListener(roomy, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(roomy.items().get("theatron:lightning_sword"), 1));
        openHeld(before, player);
        player.getOpenInventory().getTopInventory().setItem(20, new ItemStack(Material.GOLD_INGOT, 2));
        closeView(before, player);

        BukkitBackpackMechanicListener after = new BukkitBackpackMechanicListener(cramped, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        openHeld(after, player);

        assertEquals(27, player.getOpenInventory().getTopInventory().getSize(),
            "a shrunk Definition does not shrink an instance already granted three rows");
        assertEquals(Material.GOLD_INGOT, player.getOpenInventory().getTopInventory().getItem(20).getType(),
            "so nothing beyond the new size is lost or locked away");
        closeView(after, player);
    }

    @Test
    void aRetiredBackpackSaysSoInsteadOfBehavingLikeAnOrdinaryItem() throws Exception {
        ContentPlan active = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentPlan retired = StatefulContentFixture.plan(new ContentPlan.SmeltingCapability(ContentMechanicRegistry.SMELTING));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(active.items().get("theatron:lightning_sword"), 1));
        BukkitBackpackMechanicListener before = new BukkitBackpackMechanicListener(active, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        openHeld(before, player);
        closeView(before, player);

        BukkitBackpackMechanicListener after = new BukkitBackpackMechanicListener(retired, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerInteractEvent attempt = interact(player, player.getInventory().getItemInOffHand());
        after.onOpen(attempt);

        assertTrue(attempt.isCancelled(), "the click is claimed rather than falling through to vanilla");
        assertNull(sessions.of(player.getUniqueId()), "and no new session opens for a retired Definition");
    }

    @Test
    void aStoreThatFailedToStartRefusesHonestlyAndOpensNothing(@org.junit.jupiter.api.io.TempDir java.nio.file.Path root)
        throws Exception {
        java.nio.file.Files.writeString(root.resolve("records"), "a file where the directory belongs");
        FileContentBackpackStateStore store = new FileContentBackpackStateStore(
            root, Runnable::run, java.util.logging.Logger.getLogger("backpack-listener-test"));
        store.start();
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));

        PlayerInteractEvent attempt = interact(player, player.getInventory().getItemInOffHand());
        listener.onOpen(attempt);

        assertTrue(attempt.isCancelled());
        assertNull(sessions.of(player.getUniqueId()), "a failed store never opens an empty stand-in");
    }

    @Test
    void deathDrainsTheSessionAndStampsTheDroppedStack() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));
        openHeld(listener, player);
        org.bukkit.inventory.Inventory view = sessions.of(player.getUniqueId()).inventory();
        player.getOpenInventory().getTopInventory().setItem(1, new ItemStack(Material.IRON_INGOT, 6));
        ItemStack dropped = player.getInventory().getItemInOffHand().clone();
        java.util.List<ItemStack> drops = new java.util.ArrayList<>(java.util.List.of(dropped));

        listener.onDeath(new PlayerDeathEvent(player, null, drops, 0, (String) null));

        assertNull(sessions.of(player.getUniqueId()), "death drains the session first");
        org.junit.jupiter.api.Assertions.assertNotSame(view, player.getOpenInventory().getTopInventory(),
            "and closes the view: if another plugin cancels the death, no view outlives its session");
        UUID id = UUID.fromString(dropped.getItemMeta().getPersistentDataContainer()
            .get(BACKPACK_ID, PersistentDataType.STRING));
        assertEquals(6, store.load(id).contents()[1].getAmount(), "and the contents reached the store");
        assertEquals(store.load(id).revision(), dropped.getItemMeta().getPersistentDataContainer()
                .get(BACKPACK_TOKEN, PersistentDataType.LONG),
            "the drop carries the revision it closed at, so picking it up is not mistaken for a copy");
    }

    @Test
    void theOpenBackpackCannotBeDroppedOrSwappedAway() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), new ContentContainerSessions(), StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));
        openHeld(listener, player);
        ItemStack held = player.getInventory().getItemInOffHand();

        PlayerDropItemEvent drop = new PlayerDropItemEvent(player,
            player.getWorld().dropItem(player.getLocation(), held.clone()));
        listener.onDrop(drop);
        assertTrue(drop.isCancelled(), "dropping the open backpack is refused");

        PlayerDropItemEvent unrelated = new PlayerDropItemEvent(player,
            player.getWorld().dropItem(player.getLocation(), new ItemStack(Material.STONE)));
        listener.onDrop(unrelated);
        assertFalse(unrelated.isCancelled(), "any other drop is none of this listener's business");

        PlayerSwapHandItemsEvent swap = new PlayerSwapHandItemsEvent(player, held.clone(), new ItemStack(Material.STONE));
        listener.onSwapHands(swap);
        assertTrue(swap.isCancelled(), "swapping the open backpack between hands is refused");

        for (String name : java.util.List.of("onDrop", "onSwapHands")) {
            for (var method : BukkitBackpackMechanicListener.class.getMethods()) {
                if (!method.getName().equals(name)) continue;
                assertTrue(method.getAnnotation(EventHandler.class).ignoreCancelled(),
                    name + " must not resurrect a movement another plugin denied");
            }
        }
        closeView(listener, player);
    }

    @Test
    void theViewOpensOnlyAfterTheMarkerIsDurableAndTheMarkerClearsAtTheClosingRevision() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        DeferredMainThread main = new DeferredMainThread();
        BukkitBackpackMechanicListener listener =
            new BukkitBackpackMechanicListener(plan, items, store, sessions, main);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));

        openHeld(listener, player);
        UUID id = sessions.of(player.getUniqueId()).owner().id();
        assertTrue(store.dirty(id), "the marker is requested before anything can be transferred");
        // MockBukkit reports no top inventory at all before a view opens, so compare by identity.
        org.junit.jupiter.api.Assertions.assertNotSame(sessions.of(player.getUniqueId()).inventory(),
            player.getOpenInventory().getTopInventory(), "and the view — the only way to transfer — waits for it");

        main.runAll();
        assertEquals(sessions.of(player.getUniqueId()).inventory(), player.getOpenInventory().getTopInventory());

        closeView(listener, player);
        assertEquals(store.load(id).revision(), store.clearedAt(id),
            "the marker is released only against the revision the close actually produced");
    }

    @Test
    void aMarkerThatCannotBeWrittenRefusesTheOpenAndReleasesTheReservation() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        store.failMarkers = true;
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, store, sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));

        openHeld(listener, player);
        assertNull(sessions.of(player.getUniqueId()), "no marker, no session");

        store.failMarkers = false;
        openHeld(listener, player);
        assertNotNull(sessions.of(player.getUniqueId()), "and the reservation was released, so a retry succeeds");
        closeView(listener, player);
    }

    @Test
    void aPlayerWhoLeavesBeforeTheMarkerLandsNeverGetsTheView() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        DeferredMainThread main = new DeferredMainThread();
        BukkitBackpackMechanicListener listener =
            new BukkitBackpackMechanicListener(plan, items, store, sessions, main);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));
        openHeld(listener, player);
        ContentContainerSessions.Session reserved = sessions.of(player.getUniqueId());

        listener.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, (net.kyori.adventure.text.Component) null));
        main.runAll();

        assertNull(sessions.of(player.getUniqueId()));
        org.junit.jupiter.api.Assertions.assertNotSame(reserved.inventory(), player.getOpenInventory().getTopInventory(),
            "a session that changed while its marker was written is never handed a view");
    }

    @Test
    void aSettledGestureInTheViewMakesATransferDecidedBeforeItStale() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        ContentContainerSessions sessions = new ContentContainerSessions();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), sessions, StatefulContentFixture.IMMEDIATE);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        UUID viewer = player.getUniqueId();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));
        openHeld(listener, player);
        player.getOpenInventory().getTopInventory().setItem(0, new ItemStack(Material.STONE, 4));
        long read = sessions.revision(viewer).getAsLong();
        var decided = new ItemContainerContract.Request(viewer, new ItemContainerContract.ContainerSlot(
            ItemContainerContract.Side.CONTAINER, 0), new ItemContainerContract.ContainerSlot(
            ItemContainerContract.Side.CONTAINER, 1), 1, read);
        Listener denial = new Listener() {
            @EventHandler(priority = EventPriority.HIGH)
            public void deny(InventoryClickEvent event) { event.setCancelled(true); }
        };

        MockBukkit.getMock().getPluginManager().registerEvents(denial, plugin);
        MockBukkit.getMock().getPluginManager().registerEvents(listener, plugin);
        try {
            MockBukkit.getMock().getPluginManager().callEvent(new InventoryClickEvent(player.getOpenInventory(),
                InventoryType.SlotType.CONTAINER, 0, ClickType.LEFT, InventoryAction.PICKUP_ALL));
            assertEquals(read, sessions.revision(viewer).getAsLong(), "a click another plugin cancelled changed nothing");

            HandlerList.unregisterAll(denial);
            MockBukkit.getMock().getPluginManager().callEvent(new InventoryClickEvent(player.getOpenInventory(),
                InventoryType.SlotType.CONTAINER, 0, ClickType.LEFT, InventoryAction.PICKUP_ALL));
        } finally {
            HandlerList.unregisterAll(denial);
            HandlerList.unregisterAll(listener);
        }
        assertEquals(ItemContainerContract.Result.STALE, sessions.move(decided),
            "a transfer decided before a settled native click is refused rather than applied to a view it never saw");

        long afterClick = sessions.revision(viewer).getAsLong();
        listener.onDragSettled(new InventoryDragEvent(player.getOpenInventory(), null,
            new ItemStack(Material.STONE), false, java.util.Map.of(1, new ItemStack(Material.STONE))));
        assertTrue(sessions.revision(viewer).getAsLong() > afterClick, "and so does a settled drag");
        closeView(listener, player);
    }

    @Test
    void anExtensionTransferWaitsForTheViewAndAnswersToTheSameRefusalRule() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        ContentContainerSessions sessions = new ContentContainerSessions();
        DeferredMainThread main = new DeferredMainThread();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(
            plan, items, new StatefulContentFixture.MemoryBackpackStore(), sessions, main);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        UUID viewer = player.getUniqueId();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));
        // Never opened, so it has an Item key with a backpack capability but no container id yet.
        player.getInventory().setItem(5, items.create(plan.items().get("theatron:lightning_sword"), 1));
        player.getInventory().setItem(7, new ItemStack(Material.STONE, 3));
        openHeld(listener, player);

        for (long guess = 0; guess < 4; guess++) {
            assertEquals(ItemContainerContract.Result.NO_SESSION, sessions.move(move(viewer,
                ItemContainerContract.Side.PLAYER, 7, ItemContainerContract.Side.CONTAINER, 0, 3, guess)),
                "while the marker is written, the open can still be abandoned unsaved, so nothing enters");
        }
        main.runAll();
        long revision = sessions.revision(viewer).getAsLong();

        assertEquals(ItemContainerContract.Result.SLOT_UNAVAILABLE, sessions.move(move(viewer,
            ItemContainerContract.Side.PLAYER, 5, ItemContainerContract.Side.CONTAINER, 0, 1, revision)),
            "an unopened backpack cannot be nested by a transfer any more than by a click");
        assertEquals(ItemContainerContract.Result.SLOT_UNAVAILABLE, sessions.move(move(viewer,
            ItemContainerContract.Side.PLAYER, 40, ItemContainerContract.Side.PLAYER, 6, 1, revision)),
            "and the open backpack's own stack stays locked where it opened");
        assertEquals(ItemContainerContract.Result.APPLIED, sessions.move(move(viewer,
            ItemContainerContract.Side.PLAYER, 7, ItemContainerContract.Side.CONTAINER, 0, 3, revision)));
        assertEquals(3, player.getOpenInventory().getTopInventory().getItem(0).getAmount());
        closeView(listener, player);
    }

    @Test
    void aSecondOpenKeepsTheMarkerItNowOwnsWhenTheFirstOpenFinishesLate() throws Exception {
        ContentPlan plan = StatefulContentFixture.plan(
            new ContentPlan.BackpackCapability(ContentMechanicRegistry.BACKPACK, 2));
        ContentItemFactory items = StatefulContentFixture.items();
        StatefulContentFixture.MemoryBackpackStore store = new StatefulContentFixture.MemoryBackpackStore();
        ContentContainerSessions sessions = new ContentContainerSessions();
        DeferredMainThread main = new DeferredMainThread();
        BukkitBackpackMechanicListener listener = new BukkitBackpackMechanicListener(plan, items, store, sessions, main);
        PlayerMock player = MockBukkit.getMock().addPlayer();
        player.getInventory().setItemInOffHand(items.create(plan.items().get("theatron:lightning_sword"), 1));

        openHeld(listener, player);
        ContentContainerSessions.Session first = sessions.of(player.getUniqueId());
        openHeld(listener, player);
        ContentContainerSessions.Session second = sessions.of(player.getUniqueId());
        assertNotNull(second, "the second open closed the first and reserved the container again");
        org.junit.jupiter.api.Assertions.assertNotSame(first, second);
        main.runAll();

        assertTrue(store.dirty(second.owner().id()),
            "the first open's late callback must not release the marker the second open now holds");
        assertEquals(second.inventory(), player.getOpenInventory().getTopInventory());
        closeView(listener, player);
    }

    private static ItemContainerContract.Request move(UUID viewer, ItemContainerContract.Side fromSide, int from,
                                                      ItemContainerContract.Side toSide, int to, int amount, long revision) {
        return new ItemContainerContract.Request(viewer, new ItemContainerContract.ContainerSlot(fromSide, from),
            new ItemContainerContract.ContainerSlot(toSide, to), amount, revision);
    }

    /** Holds main-thread work until the test releases it, the way the real scheduler defers it. */
    private static final class DeferredMainThread implements com.apeyron.theatron.api.MainThread {
        private final java.util.List<Runnable> tasks = new java.util.ArrayList<>();
        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public com.apeyron.theatron.api.Registration later(long delayTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
        @Override public com.apeyron.theatron.api.Registration repeating(long delay, long period, Runnable task) {
            throw new UnsupportedOperationException();
        }
        void runAll() {
            while (!tasks.isEmpty()) tasks.remove(0).run();
        }
    }

    private static void openHeld(BukkitBackpackMechanicListener listener, PlayerMock player) {
        listener.onOpen(interact(player, player.getInventory().getItemInOffHand()));
    }

    private static void closeView(BukkitBackpackMechanicListener listener, PlayerMock player) {
        listener.onClose(new InventoryCloseEvent(player.getOpenInventory()));
    }

    private static PlayerInteractEvent interact(PlayerMock player, ItemStack backpack) {
        return new PlayerInteractEvent(
            player, Action.RIGHT_CLICK_AIR, backpack, null, BlockFace.SELF, EquipmentSlot.OFF_HAND);
    }
}
