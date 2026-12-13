package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemInventoryContract;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;

class ItemInventoryContractTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final ItemInventoryContract.Custom CUSTOM = new ItemInventoryContract.Custom(new RuntimeResourceReference("theatron:item", KEY));
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;

    @BeforeEach void setUp() throws Exception {
        var server = MockBukkit.mock();
        active = new ActiveContentRuntime(StatefulContentFixture.items(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> 0, error -> fail(error));
        player = server.addPlayer();
    }
    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
    }

    @Test void vanillaTakeRemovesAvailableItemsAcrossEquipmentWithoutTakingCustomCarriers() {
        var inventory = player.getInventory();
        inventory.setItem(0, new ItemStack(Material.PAPER, 3));
        inventory.setItem(1, active.createItem(KEY, 4));
        inventory.setBoots(new ItemStack(Material.PAPER, 2));
        inventory.setHelmet(active.createItem(KEY, 1));
        inventory.setItemInOffHand(new ItemStack(Material.PAPER, 5));
        var request = new ItemInventoryContract.Request(player.getUniqueId(), new ItemInventoryContract.Vanilla("minecraft:paper"),
            64, ItemInventoryContract.Operation.TAKE_AVAILABLE);
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(request).getCompletion().toCompletableFuture().join());
        assertNull(inventory.getItem(0));
        assertTrue(inventory.getBoots() == null || inventory.getBoots().getType().isAir());
        assertTrue(inventory.getItemInOffHand().getType().isAir());
        assertEquals(4, inventory.getItem(1).getAmount()); assertEquals(KEY, active.itemKey(inventory.getItem(1)));
        assertEquals(1, inventory.getHelmet().getAmount()); assertEquals(KEY, active.itemKey(inventory.getHelmet()));
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(request).getCompletion().toCompletableFuture().join(),
            "No matching items still completes an available-removal action");
        assertEquals(4, inventory.getItem(1).getAmount()); assertEquals(1, inventory.getHelmet().getAmount());
        runtime.replaceContent(ContentPlan.empty("retired", "0".repeat(64)));
        runtime.afterPublication();
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(request).getCompletion().toCompletableFuture().join());
        assertEquals(4, inventory.getItem(1).getAmount()); assertEquals(1, inventory.getHelmet().getAmount(),
            "Retired keyed stacks remain custom and cannot match a vanilla carrier");
    }

    @Test void customTakeMatchesIdentityAcrossAllSlotsAndPreservesPartialRemainder() {
        var inventory = player.getInventory();
        inventory.setItem(0, active.createItem(KEY, 3));
        inventory.setItem(1, new ItemStack(Material.PAPER, 2));
        inventory.setHelmet(active.createItem(KEY, 4));
        inventory.setItemInOffHand(active.createItem(KEY, 1));
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(new ItemInventoryContract.Request(
            player.getUniqueId(), CUSTOM, 5, ItemInventoryContract.Operation.TAKE_AVAILABLE)).getCompletion().toCompletableFuture().join());
        assertNull(inventory.getItem(0)); assertEquals(2, inventory.getItem(1).getAmount());
        assertEquals(2, inventory.getHelmet().getAmount()); assertEquals(KEY, active.itemKey(inventory.getHelmet()));
        assertEquals(1, inventory.getItemInOffHand().getAmount());
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(new ItemInventoryContract.Request(
            player.getUniqueId(), CUSTOM, 64, ItemInventoryContract.Operation.TAKE_AVAILABLE)).getCompletion().toCompletableFuture().join());
        assertTrue(inventory.getHelmet() == null || inventory.getHelmet().getType().isAir());
        assertTrue(inventory.getItemInOffHand().getType().isAir()); assertEquals(2, inventory.getItem(1).getAmount());
    }

    @Test void invalidInputsAndUnavailableOwnersCannotMutateInventory() {
        var id = player.getUniqueId();
        player.getInventory().setItem(0, new ItemStack(Material.STONE, 3));
        for (int amount : new int[] {0, 65}) assertThrows(IllegalArgumentException.class, () ->
            new ItemInventoryContract.Request(id, CUSTOM, amount, ItemInventoryContract.Operation.GIVE));
        assertThrows(IllegalArgumentException.class, () -> new ItemInventoryContract.Custom(new RuntimeResourceReference("theatron:quest", "theatron:q")));
        for (String key : new String[] {"stone", "Minecraft:stone", "minecraft:", "a".repeat(129)})
            assertThrows(IllegalArgumentException.class, () -> new ItemInventoryContract.Vanilla(key));
        for (var operation : ItemInventoryContract.Operation.values()) {
            for (String key : new String[] {"minecraft:air", "minecraft:water", "minecraft:missing"})
                assertEquals(ItemInventoryContract.Result.INVALID_MATERIAL, runtime.inventory(new ItemInventoryContract.Request(
                    id, new ItemInventoryContract.Vanilla(key), 1, operation)).getCompletion().toCompletableFuture().join());
            assertEquals(ItemInventoryContract.Result.ITEM_UNAVAILABLE, runtime.inventory(new ItemInventoryContract.Request(id,
                new ItemInventoryContract.Custom(new RuntimeResourceReference("theatron:item", "theatron:missing")), 1, operation))
                .getCompletion().toCompletableFuture().join());
            assertEquals(ItemInventoryContract.Result.PLAYER_UNAVAILABLE, runtime.inventory(new ItemInventoryContract.Request(
                java.util.UUID.randomUUID(), CUSTOM, 1, operation)).getCompletion().toCompletableFuture().join());
        }
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.inventory(new ItemInventoryContract.Request(id, CUSTOM, 1, ItemInventoryContract.Operation.GIVE)));
        assertEquals(3, player.getInventory().getItem(0).getAmount());
    }

    @Test void revokedInvocationDuringInventoryReadCannotCommitEitherOperation() {
        player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "InventoryGuard"));
        MockBukkit.getMock().addPlayer(player);
        var inventory = player.getInventory();
        inventory.setItem(0, new ItemStack(Material.PAPER, 3));
        var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
        org.mockito.Mockito.doAnswer(call -> { allowed.set(false); return inventory; }).when(player).getInventory();
        for (var kind : ItemInventoryContract.Operation.values()) {
            allowed.set(true);
            var operation = com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
                if (!allowed.get()) throw new IllegalStateException("Invocation retired"); return kotlin.Unit.INSTANCE;
            }, () -> runtime.inventory(new ItemInventoryContract.Request(player.getUniqueId(), new ItemInventoryContract.Vanilla("minecraft:paper"), 2, kind)));
            var failure = assertThrows(java.util.concurrent.CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
            assertEquals("Invocation retired", failure.getCause().getMessage());
            assertEquals(3, inventory.getItem(0).getAmount());
        }
    }

    @Test void publicationDuringInventoryReadInvalidatesBothOperationsBeforeMutation() {
        player = org.mockito.Mockito.spy(new PlayerMock(MockBukkit.getMock(), "PublicationInventory"));
        MockBukkit.getMock().addPlayer(player);
        var inventory = player.getInventory();
        inventory.setItem(0, new ItemStack(Material.PAPER, 3));
        var original = active.snapshot();
        for (var kind : ItemInventoryContract.Operation.values()) {
            org.mockito.Mockito.doAnswer(call -> {
                runtime.replaceContent(ContentPlan.empty("replacement", "0".repeat(64))); return inventory;
            }).when(player).getInventory();
            var operation = runtime.inventory(new ItemInventoryContract.Request(player.getUniqueId(),
                new ItemInventoryContract.Vanilla("minecraft:paper"), 2, kind));
            var failure = assertThrows(java.util.concurrent.CompletionException.class, () -> operation.getCompletion().toCompletableFuture().join());
            assertEquals("Item inventory source retired during effect", failure.getCause().getMessage());
            org.mockito.Mockito.doReturn(inventory).when(player).getInventory();
            assertEquals(3, inventory.getItem(0).getAmount());
            runtime.afterPublication(); runtime.replaceContent(original); runtime.afterPublication();
        }
    }

    @Test void inventoryMutationsRequireTheServerThread() {
        runtime.close();
        var serverThread = new java.util.concurrent.atomic.AtomicBoolean(true);
        runtime = new ItemExtensionRuntime(active, serverThread::get, () -> 0, error -> fail(error));
        try {
            serverThread.set(false);
            for (var kind : ItemInventoryContract.Operation.values()) assertThrows(IllegalStateException.class,
                () -> runtime.inventory(new ItemInventoryContract.Request(player.getUniqueId(), CUSTOM, 1, kind)));
        } finally { serverThread.set(true); }
    }

    @Test void givePreservesFullCustomQuantityNativeStackLimitsAndOverflow() throws Exception {
        runtime.close();
        active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> 0, error -> fail(error));
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(new ItemInventoryContract.Request(
            player.getUniqueId(), CUSTOM, 3, ItemInventoryContract.Operation.GIVE)).getCompletion().toCompletableFuture().join());
        var customStacks = java.util.Arrays.stream(player.getInventory().getContents())
            .filter(stack -> KEY.equals(active.itemKey(stack))).toList();
        assertEquals(3, customStacks.size());
        customStacks.forEach(stack -> { assertEquals(1, stack.getAmount()); assertEquals(1, stack.getMaxStackSize()); });
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(new ItemInventoryContract.Request(
            player.getUniqueId(), new ItemInventoryContract.Vanilla("minecraft:ender_pearl"), 20,
            ItemInventoryContract.Operation.GIVE)).getCompletion().toCompletableFuture().join());
        var pearls = java.util.Arrays.stream(player.getInventory().getContents())
            .filter(stack -> stack != null && stack.getType() == Material.ENDER_PEARL).toList();
        assertEquals(20, pearls.stream().mapToInt(ItemStack::getAmount).sum());
        assertTrue(pearls.stream().allMatch(stack -> stack.getAmount() <= 16));
        // MockBukkit addItem also scans equipment slots; fill all slots to prove actual overflow.
        for (int slot = 0; slot < player.getInventory().getSize(); slot++) player.getInventory().setItem(slot, new ItemStack(Material.STONE, 64));
        assertEquals(ItemInventoryContract.Result.APPLIED, runtime.inventory(new ItemInventoryContract.Request(
            player.getUniqueId(), CUSTOM, 2, ItemInventoryContract.Operation.GIVE)).getCompletion().toCompletableFuture().join());
        var overflow = player.getWorld().getEntitiesByClass(org.bukkit.entity.Item.class).stream()
            .map(org.bukkit.entity.Item::getItemStack).filter(stack -> KEY.equals(active.itemKey(stack))).toList();
        assertEquals(2, overflow.stream().mapToInt(ItemStack::getAmount).sum());
        assertTrue(overflow.stream().allMatch(stack -> stack.getAmount() == 1));
        assertEquals(64, player.getInventory().getItem(0).getAmount());
    }
}
