package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ItemCooldownContract;
import com.apeyron.theatron.api.content.ItemCooldownKey;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import org.bukkit.Bukkit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import java.util.concurrent.atomic.AtomicLong;
import static org.junit.jupiter.api.Assertions.*;

final class ItemNamedCooldownTest {
    private static final RuntimeResourceReference ITEM =
        new RuntimeResourceReference("theatron:item", "theatron:lightning_sword");
    private static final RuntimeResourceReference OTHER_ITEM =
        new RuntimeResourceReference("theatron:item", "theatron:other_sword");
    private final AtomicLong now = new AtomicLong(1_000);
    private final java.util.concurrent.atomic.AtomicReference<Runnable> clockHook = new java.util.concurrent.atomic.AtomicReference<>();
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;

    @BeforeEach void setUp() throws Exception {
        MockBukkit.mock();
        var source = ContentRuntimeFixture.plan();
        var original = source.items().get(ITEM.key());
        var items = new java.util.HashMap<>(source.items());
        items.put(OTHER_ITEM.key(), new ContentPlan.ItemDefinition(OTHER_ITEM.key(), original.carrierMaterial(),
            original.presentation(), original.components(), original.capabilities(),
            original.persistentData(), original.interactionBindings()));
        active = new ActiveContentRuntime(StatefulContentFixture.items(), new ContentPlan(
            source.acquiredDeploymentId(), source.presentationInputHash(), items, source.recipes()));
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> 0, error -> fail(error),
            () -> null, () -> {
                Runnable hook = clockHook.getAndSet(null);
                if (hook != null) hook.run();
                return now.get();
            });
        player = MockBukkit.getMock().addPlayer();
    }

    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
    }

    @Test void namedThrustCommitShowsWallClockCountdownWithoutMakingReadyReadsWrite() {
        var viewer = org.mockito.Mockito.spy(player);
        org.mockito.Mockito.doNothing().when(viewer).sendActionBar(org.mockito.ArgumentMatchers.any(net.kyori.adventure.text.Component.class));
        var main = org.mockito.Mockito.mock(com.apeyron.theatron.api.MainThread.class);
        org.mockito.Mockito.when(main.repeating(org.mockito.ArgumentMatchers.eq(2L), org.mockito.ArgumentMatchers.eq(2L), org.mockito.ArgumentMatchers.any()))
            .thenReturn((com.apeyron.theatron.api.Registration) () -> {});
        try (var bukkit = org.mockito.Mockito.mockStatic(Bukkit.class, org.mockito.Mockito.CALLS_REAL_METHODS)) {
            bukkit.when(() -> Bukkit.getPlayer(player.getUniqueId())).thenReturn(viewer);
            runtime.bindThrustFeedback(main);
            var key = new ItemCooldownKey(player.getUniqueId(), ITEM, "theatron:guided-thrust");
            assertTrue(runtime.cooldownReady(key)); org.mockito.Mockito.verify(viewer, org.mockito.Mockito.never()).sendActionBar(org.mockito.ArgumentMatchers.any(net.kyori.adventure.text.Component.class));
            assertEquals(ItemCooldownContract.Result.APPLIED, set(key, 40));
            var captured = org.mockito.ArgumentCaptor.forClass(net.kyori.adventure.text.Component.class);
            org.mockito.Mockito.verify(viewer).sendActionBar(captured.capture());
            assertTrue(net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer.plainText().serialize(captured.getValue()).contains("Charged thrust"));
            now.set(2999); assertFalse(runtime.cooldownReady(key));
            now.set(3000); assertTrue(runtime.cooldownReady(key));
            org.mockito.Mockito.verify(viewer).sendActionBar(org.mockito.ArgumentMatchers.any(net.kyori.adventure.text.Component.class));
            runtime.close(); org.mockito.Mockito.verify(viewer, org.mockito.Mockito.never()).sendActionBar(net.kyori.adventure.text.Component.empty());
        }
    }

    @Test void namedDeadlineCommitsBeforeCompletionAndExpiresAtExactWallClockBoundary() {
        var key = new ItemCooldownKey(player.getUniqueId(), ITEM, "theatron:spell");
        assertTrue(runtime.cooldownReady(key));
        var operation = runtime.setCooldown(new ItemCooldownContract.Request(key, 20));
        operation.getCompletion().thenAccept(result -> {
            assertEquals(ItemCooldownContract.Result.APPLIED, result);
            assertFalse(runtime.cooldownReady(key));
        }).toCompletableFuture().join();
        now.set(1_999);
        assertFalse(runtime.cooldownReady(key));
        now.set(2_000);
        assertTrue(runtime.cooldownReady(key));
    }

    @Test void identitySeparatesPlayerItemAndNameAndRepeatedSetReplacesDeadline() {
        var key = new ItemCooldownKey(player.getUniqueId(), ITEM, "theatron:spell");
        assertEquals(ItemCooldownContract.Result.APPLIED, set(key, 20));
        assertTrue(runtime.cooldownReady(new ItemCooldownKey(MockBukkit.getMock().addPlayer().getUniqueId(), ITEM, key.name())));
        assertTrue(runtime.cooldownReady(new ItemCooldownKey(player.getUniqueId(), OTHER_ITEM, key.name())));
        assertTrue(runtime.cooldownReady(new ItemCooldownKey(player.getUniqueId(), ITEM, "theatron:other")));
        now.set(1_500);
        assertEquals(ItemCooldownContract.Result.APPLIED, set(key, 20));
        now.set(2_000);
        assertFalse(runtime.cooldownReady(key));
        now.set(2_500);
        assertTrue(runtime.cooldownReady(key));
        now.set(2_499);
        assertFalse(runtime.cooldownReady(key), "Wall-clock rollback is not silently converted to tick time");
    }

    @Test void newKeyAtCapacityEvictsOldestInsertionAndUpdatingExistingKeyDoesNotReorder() {
        for (int index = 0; index < 10_000; index++)
            assertEquals(ItemCooldownContract.Result.APPLIED, set(key(index), 20));
        assertEquals(ItemCooldownContract.Result.APPLIED, set(key(0), 1_728_000));
        assertFalse(runtime.cooldownReady(key(0)));
        assertFalse(runtime.cooldownReady(key(1)));
        assertEquals(ItemCooldownContract.Result.APPLIED, set(key(10_000), 20));
        assertTrue(runtime.cooldownReady(key(0)));
        assertFalse(runtime.cooldownReady(key(1)));
        assertFalse(runtime.cooldownReady(key(10_000)));
    }

    @Test void retirementClearsNamedStateAndNewRuntimeDoesNotRestoreIt() {
        var key = key(0);
        set(key, 20);
        runtime.onWorldChange(new org.bukkit.event.player.PlayerChangedWorldEvent(player, player.getWorld()));
        assertTrue(runtime.cooldownReady(key));
        set(key, 20);
        runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, net.kyori.adventure.text.Component.empty()));
        assertTrue(runtime.cooldownReady(key));
        set(key, 20);
        runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(player,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new java.util.ArrayList<>()));
        assertTrue(runtime.cooldownReady(key));
        set(key, 20);
        runtime.replaceContent(active.snapshot());
        runtime.afterPublication();
        assertTrue(runtime.cooldownReady(key));
        set(key, 20);
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.cooldownReady(key));
        assertThrows(IllegalStateException.class, () -> set(key, 20));
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, () -> 0, error -> fail(error), () -> null, now::get);
        assertTrue(runtime.cooldownReady(key));
    }

    @Test void invalidUnavailableAndOffThreadRequestsFailWithoutCreatingState() throws Exception {
        var key = key(0);
        for (int ticks : new int[] {0, -1, 1_728_001})
            assertThrows(IllegalArgumentException.class, () -> new ItemCooldownContract.Request(key, ticks));
        for (String name : new String[] {"", "bare", "UPPER:key", "theatron:" + "a".repeat(120)})
            assertThrows(IllegalArgumentException.class, () -> new ItemCooldownKey(player.getUniqueId(), ITEM, name));
        assertThrows(IllegalArgumentException.class, () -> new ItemCooldownKey(player.getUniqueId(),
            new RuntimeResourceReference("theatron:npc", "theatron:npc"), "theatron:spell"));
        var missingPlayer = new ItemCooldownKey(java.util.UUID.randomUUID(), ITEM, key.name());
        assertEquals(ItemCooldownContract.Result.PLAYER_UNAVAILABLE, set(missingPlayer, 20));
        assertThrows(IllegalStateException.class, () -> runtime.cooldownReady(missingPlayer));
        var missingItem = new ItemCooldownKey(player.getUniqueId(),
            new RuntimeResourceReference("theatron:item", "theatron:missing"), key.name());
        assertEquals(ItemCooldownContract.Result.ITEM_UNAVAILABLE, set(missingItem, 20));
        assertThrows(IllegalStateException.class, () -> runtime.cooldownReady(missingItem));
        try (var worker = java.util.concurrent.Executors.newSingleThreadExecutor()) {
            for (Runnable call : java.util.List.<Runnable>of(() -> runtime.cooldownReady(key), () -> set(key, 20))) {
                var failure = assertThrows(java.util.concurrent.ExecutionException.class, () -> worker.submit(call).get());
                assertInstanceOf(IllegalStateException.class, failure.getCause());
            }
        }
        assertTrue(runtime.cooldownReady(key));
        now.set(Long.MAX_VALUE);
        assertThrows(ArithmeticException.class, () -> set(key, 20));
        now.set(1_000);
        assertTrue(runtime.cooldownReady(key));
    }

    @Test void reentrantRetirementInvalidatesReadsAndPreventsLateCooldownCommit() {
        var key = key(0);
        set(key, 20);
        clockHook.set(() -> runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, net.kyori.adventure.text.Component.empty())));
        assertThrows(IllegalStateException.class, () -> runtime.cooldownReady(key));
        assertTrue(runtime.cooldownReady(key));
        clockHook.set(() -> runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, net.kyori.adventure.text.Component.empty())));
        assertThrows(IllegalStateException.class, () -> set(key, 20));
        assertTrue(runtime.cooldownReady(key));
        clockHook.set(() -> { runtime.replaceContent(active.snapshot()); runtime.afterPublication(); });
        assertThrows(IllegalStateException.class, () -> set(key, 20));
        assertTrue(runtime.cooldownReady(key));
        clockHook.set(runtime::close);
        assertThrows(IllegalStateException.class, () -> set(key, 20));
    }

    @Test void revokedHostAuthorityCannotCommitAfterClockReturns() {
        var key = key(0);
        var allowed = new java.util.concurrent.atomic.AtomicBoolean(true);
        clockHook.set(() -> allowed.set(false));
        assertThrows(IllegalStateException.class, () ->
            com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation.INSTANCE.invoke(() -> {
                if (!allowed.get()) throw new IllegalStateException("Execution retired");
                return kotlin.Unit.INSTANCE;
            }, () -> runtime.setCooldown(new ItemCooldownContract.Request(key, 20))));
        assertTrue(runtime.cooldownReady(key));
    }

    private ItemCooldownKey key(int index) {
        return new ItemCooldownKey(player.getUniqueId(), ITEM, "theatron:cooldown_" + index);
    }

    private ItemCooldownContract.Result set(ItemCooldownKey key, int ticks) {
        return runtime.setCooldown(new ItemCooldownContract.Request(key, ticks)).getCompletion().toCompletableFuture().join();
    }
}
