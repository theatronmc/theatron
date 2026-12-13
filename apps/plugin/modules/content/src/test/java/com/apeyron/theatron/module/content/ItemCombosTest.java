package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityCausation;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemComboContract;
import com.apeyron.theatron.api.content.ItemComboContract.Counted;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.WorldEntityEffectsContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import io.papermc.paper.event.entity.EntityEquipmentChangedEvent;
import org.bukkit.Bukkit;
import org.bukkit.NamespacedKey;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

final class ItemCombosTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);
    private static final String ABILITY = "theatron:combat.combo";

    private final AtomicInteger tick = new AtomicInteger(100);
    private final List<Throwable> failures = new ArrayList<>();
    private final List<WorldEntityEffectsContract.Request> launches = new ArrayList<>();
    private final List<Runnable> later = new ArrayList<>();
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock attacker;
    private PlayerMock victim;

    private final WorldEntityEffectsContract world = new WorldEntityEffectsContract() {
        @Override public EffectOperation<Result> submit(Request request) {
            launches.add(request);
            return new EffectOperation<>(UUID.randomUUID(), CompletableFuture.completedFuture(Result.DISPATCHED));
        }
        @Override public EffectOperation<Damaged> damage(Damage request) { throw new AssertionError("Combos only launch"); }
    };

    private final MainThread main = new MainThread() {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delay, Runnable task) {
            assertEquals(1, delay, "the launch waits exactly one tick, for vanilla knockback to land first");
            later.add(task);
            return () -> later.remove(task);
        }
        @Override public Registration repeating(long delay, long period, Runnable task) { throw new AssertionError("Combos keep no task"); }
    };

    @BeforeEach void setUp() throws Exception {
        MockBukkit.mock();
        active = new ActiveContentRuntime(StatefulContentFixture.items(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, failures::add);
        runtime.bindWorldEffects(world, main);
        attacker = MockBukkit.getMock().addPlayer();
        victim = MockBukkit.getMock().addPlayer();
    }

    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
    }

    private ItemComboContract.Request request(PlayerMock target, int hits, int window) {
        return new ItemComboContract.Request(attacker.getUniqueId(), ITEM, target.getUniqueId(), hits, window, 2.0, 0.5, ABILITY);
    }

    private Counted hit(ItemComboContract.Request request) {
        return runtime.combo(request).getCompletion().toCompletableFuture().join();
    }

    private void nextTick() {
        tick.incrementAndGet();
        for (Runnable task : List.copyOf(later)) { later.remove(task); task.run(); }
    }

    private WorldEntityEffectsContract.Launch launch(PlayerMock target) {
        return new WorldEntityEffectsContract.Launch(attacker.getUniqueId(), target.getUniqueId(), 2.0, 0.5);
    }

    @Test void consecutiveHitsFinishTheComboAndLaunchOnTheNextTick() {
        var request = request(victim, 3, 20);
        assertEquals(new Counted(AbilityOutcome.APPLIED, 1, false, "counted"), hit(request));
        tick.addAndGet(20);
        assertEquals(new Counted(AbilityOutcome.APPLIED, 2, false, "counted"), hit(request), "a hit exactly at the window still counts");
        tick.addAndGet(5);
        assertEquals(new Counted(AbilityOutcome.APPLIED, 3, true, "finished"), hit(request));
        assertTrue(launches.isEmpty(), "vanilla knockback lands first, inside the hit's own tick");
        nextTick();
        assertEquals(List.of(launch(victim)), launches);
        assertEquals(new Counted(AbilityOutcome.APPLIED, 1, false, "counted"), hit(request), "the count starts again");
        assertTrue(later.isEmpty());
        assertTrue(failures.isEmpty());
    }

    @Test void anotherTargetAHeldItemChangeOrALongerPauseStartsAgain() {
        PlayerMock second = MockBukkit.getMock().addPlayer();
        hit(request(victim, 3, 20));
        assertEquals(2, hit(request(victim, 3, 20)).count());
        assertEquals(1, hit(request(second, 3, 20)).count(), "another target starts again");
        assertEquals(2, hit(request(second, 3, 20)).count());
        runtime.onHeldSlot(new org.bukkit.event.player.PlayerItemHeldEvent(attacker, 0, 1));
        assertEquals(1, hit(request(second, 3, 20)).count(), "switching the held item starts again");
        runtime.onSwapHands(new org.bukkit.event.player.PlayerSwapHandItemsEvent(attacker, new ItemStack(org.bukkit.Material.STICK),
            new ItemStack(org.bukkit.Material.AIR)));
        assertEquals(1, hit(request(second, 3, 20)).count(), "swapping hands starts again");
        tick.addAndGet(21);
        assertEquals(1, hit(request(second, 3, 20)).count(), "a pause longer than the window starts again");
        assertTrue(launches.isEmpty());
    }

    @Test void theMainHandLeavingTheItemByAnyRouteStartsAgainWhileAStateChangeKeepsTheCount() {
        var held = active.createItem(KEY, 1);
        attacker.getInventory().setItemInMainHand(held);
        var request = request(victim, 5, 20);
        hit(request);
        assertEquals(2, hit(request).count());
        // The same stack after spending a charge (or losing durability) is still the Item.
        var spent = held.clone();
        var meta = spent.getItemMeta();
        meta.getPersistentDataContainer().set(NamespacedKey.fromString("theatron:item_charges"), PersistentDataType.INTEGER, 2);
        spent.setItemMeta(meta);
        runtime.onEquipment(changed(EquipmentSlot.HAND, held, spent));
        assertEquals(3, hit(request).count(), "a state change of the held stack keeps the count");
        // Moved away through the inventory and back inside the window, with no slot change and no hand swap.
        var stone = new ItemStack(org.bukkit.Material.STONE);
        runtime.onEquipment(changed(EquipmentSlot.HAND, spent, stone));
        runtime.onEquipment(changed(EquipmentSlot.HAND, stone, spent));
        assertEquals(1, hit(request).count(), "the main hand left the Item, so the count starts again");
        // The off hand is not the hand whose Item counts.
        runtime.onEquipment(changed(EquipmentSlot.OFF_HAND, new ItemStack(org.bukkit.Material.AIR), spent));
        assertEquals(2, hit(request).count());
        assertTrue(launches.isEmpty());
        assertTrue(failures.isEmpty());
    }

    private EntityEquipmentChangedEvent changed(EquipmentSlot slot, ItemStack before, ItemStack after) {
        var change = mock(EntityEquipmentChangedEvent.EquipmentChange.class);
        when(change.oldItem()).thenReturn(before);
        when(change.newItem()).thenReturn(after);
        return new EntityEquipmentChangedEvent(attacker, Map.of(slot, change));
    }

    @Test void generatedHitsNeverCountAndRefusalsLeaveTheCountAsItWas() {
        var request = request(victim, 5, 20);
        assertEquals(1, hit(request).count());
        var generated = AbilityCausation.root(ITEM, Optional.of("combo")).generate("theatron:combat.bleed").orElseThrow();
        assertEquals(new Counted(AbilityOutcome.DENIED, 0, false, "Damage generated by an ability never advances a combo"),
            AbilityCausation.within(generated, () -> hit(request)));
        // The frame an Item program actually runs in: admission clears the ability and keeps the lineage.
        assertEquals(new Counted(AbilityOutcome.DENIED, 0, false, "Damage generated by an ability never advances a combo"),
            AbilityCausation.within(generated.admitting(ITEM, Optional.of("combo")), () -> hit(request)),
            "a program observing a generated hit still sees it as generated");
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, hit(request(attacker, 5, 20)).outcome(), "no comboing oneself");
        assertEquals(AbilityOutcome.STALE, hit(new ItemComboContract.Request(attacker.getUniqueId(),
            new RuntimeResourceReference("theatron:item", "theatron:not_in_plan"), victim.getUniqueId(), 5, 20, 2, 0.5, ABILITY)).outcome());
        assertEquals(2, hit(request).count(), "refusals left the count as it was");
        runtime.bindWorldEffects(null, main);
        assertEquals(new Counted(AbilityOutcome.FAILED, 0, false, "No launch provider is available"), hit(request));
        runtime.bindWorldEffects(world, main);
        assertEquals(1, hit(request).count(), "losing the provider dropped the count");
        victim.setHealth(0);
        assertEquals(AbilityOutcome.NO_ELIGIBLE_TARGET, hit(request).outcome());
        attacker.disconnect();
        assertEquals(AbilityOutcome.STALE, hit(request(MockBukkit.getMock().addPlayer(), 5, 20)).outcome());
    }

    @Test void aComboAndTheLaunchItEarnedEndWithAttackerTargetGenerationAndProvider() throws Exception {
        ContentPlan republished = ContentRuntimeFixture.plan();
        record Ending(String name, boolean attackerSide, Runnable run) {}
        List<Ending> endings = List.of(
            new Ending("target death", false, () -> {
                victim.setHealth(0);
                runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(victim,
                    org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.GENERIC).build(), new ArrayList<>()));
            }),
            new Ending("target quit", false, () -> runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(victim,
                net.kyori.adventure.text.Component.empty()))),
            new Ending("attacker quit", true, () -> runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(attacker,
                net.kyori.adventure.text.Component.empty()))),
            new Ending("attacker world change", true, () -> runtime.onWorldChange(
                new org.bukkit.event.player.PlayerChangedWorldEvent(attacker, attacker.getWorld()))),
            new Ending("publication", true, () -> runtime.replaceContent(republished)),
            new Ending("provider loss", true, () -> runtime.bindWorldEffects(null, main)));
        for (Ending ending : endings) {
            runtime.bindWorldEffects(world, main);
            // A MockBukkit player stays dead once killed, so every ending gets a target of its own.
            victim = MockBukkit.getMock().addPlayer();
            launches.clear();
            assertEquals(1, hit(request(victim, 2, 20)).count(), ending.name());
            assertTrue(hit(request(victim, 2, 20)).finished(), ending.name());
            if (ending.attackerSide()) {
                runtime.bindWorldEffects(world, main);
                nextTick();
                launches.clear();
                assertEquals(1, hit(request(victim, 3, 20)).count(), ending.name());
                ending.run().run();
                runtime.afterPublication();
                runtime.bindWorldEffects(world, main);
                assertEquals(1, hit(request(victim, 3, 20)).count(), "the count did not survive " + ending.name());
                assertTrue(hit(request(victim, 2, 20)).finished(), ending.name());
            }
            ending.run().run();
            runtime.afterPublication();
            nextTick();
            assertTrue(launches.isEmpty(), "no launch after " + ending.name());
            assertTrue(later.isEmpty(), ending.name());
        }
        assertTrue(failures.isEmpty());
    }

    @Test void switchingItemsKeepsALaunchAlreadyEarned() {
        hit(request(victim, 2, 20));
        assertTrue(hit(request(victim, 2, 20)).finished());
        runtime.onHeldSlot(new org.bukkit.event.player.PlayerItemHeldEvent(attacker, 0, 1));
        nextTick();
        assertEquals(List.of(launch(victim)), launches);
    }

    @Test void requestsAndResultsKeepTheirBounds() {
        UUID player = UUID.randomUUID();
        UUID target = UUID.randomUUID();
        for (int[] bounds : new int[][] {{1, 20}, {17, 20}, {3, 0}, {3, 1201}})
            assertThrows(IllegalArgumentException.class,
                () -> new ItemComboContract.Request(player, ITEM, target, bounds[0], bounds[1], 2, 0.5, ABILITY));
        for (double[] parts : new double[][] {{-0.1, 0}, {16.01, 0}, {0, 16.5}, {Double.NaN, 0}})
            assertThrows(IllegalArgumentException.class,
                () -> new ItemComboContract.Request(player, ITEM, target, 3, 20, parts[0], parts[1], ABILITY));
        assertThrows(IllegalArgumentException.class, () -> new ItemComboContract.Request(player, ITEM, target, 3, 20, 2, 0.5, "combo"));
        assertThrows(IllegalArgumentException.class, () -> new ItemComboContract.Request(player,
            new RuntimeResourceReference("theatron:variable.integer", KEY), target, 3, 20, 2, 0.5, ABILITY));
        assertThrows(IllegalArgumentException.class, () -> new Counted(AbilityOutcome.APPLIED, 0, false, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Counted(AbilityOutcome.DENIED, 1, false, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Counted(AbilityOutcome.DENIED, 0, true, "x"));
        assertThrows(IllegalArgumentException.class, () -> new Counted(AbilityOutcome.CANCELLED, 0, false, "x"));
    }
}
