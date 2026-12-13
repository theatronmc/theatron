package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.content.ItemThrustContract.Charge;
import com.apeyron.theatron.api.content.ItemThrustContract.Charged;
import com.apeyron.theatron.api.content.ItemThrustContract.Release;
import com.apeyron.theatron.api.content.ItemThrustContract.Released;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.EffectInvocation;
import io.papermc.paper.event.entity.EntityEquipmentChangedEvent;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalDouble;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Content's charged-thrust state through real clicks: every source comes from a Paper interact event
 * Content observed, and time is the Content tick. The charge fills in 20 ticks, thrusts from half of
 * that and lasts at most 60.
 */
final class ItemThrustsTest {
    private static final String KEY = "theatron:lightning_sword";
    private static final RuntimeResourceReference ITEM = new RuntimeResourceReference("theatron:item", KEY);

    private final AtomicInteger tick = new AtomicInteger(100);
    private final List<Throwable> failures = new ArrayList<>();
    private final List<ItemEventsContract.Occurrence> observed = new ArrayList<>();
    private ServerMock server;
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;

    @BeforeEach void setUp() throws Exception {
        server = MockBukkit.mock();
        active = new ActiveContentRuntime(StatefulContentFixture.paperItems(), ContentRuntimeFixture.plan());
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, failures::add);
        server.getPluginManager().registerEvents(runtime, MockBukkit.createMockPlugin());
        runtime.subscribe(ItemEventsContract.Kind.INTERACT, ITEM, observed::add);
        player = holder();
    }

    @AfterEach void tearDown() {
        if (runtime != null) runtime.close();
        MockBukkit.unmock();
        assertTrue(failures.isEmpty(), failures.toString());
    }

    @Test void aChargeFillsWithTimeAndItsReleaseSaysHowFull() {
        assertEquals(new Charged(AbilityOutcome.APPLIED, true, "started"), charge(player, right(player)));
        assertEquals(1, runtime.activeThrusts());
        advance(10);
        assertEquals(new Released(AbilityOutcome.APPLIED, OptionalDouble.of(0.5), "Released after 10 ticks"), release(player, left(player)));
        assertEquals(0, runtime.activeThrusts(), "a release ends the charge");
        advance(1);
        assertEquals(new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "No charge is running for this Item"),
            release(player, left(player)), "nothing is left to release twice");
        // Past the charge time it is full, and stays full up to the longest hold.
        charge(player, right(player));
        advance(60);
        assertEquals(OptionalDouble.of(1), release(player, left(player)).charge());
    }

    @Test void aHeldButtonNeverResetsTheChargeButAnExpiredOneStartsAfresh() {
        charge(player, right(player));
        advance(8);
        assertEquals(new Charged(AbilityOutcome.APPLIED, false, "Already charging from this slot; the charge keeps its start"),
            charge(player, right(player)));
        advance(8);
        assertEquals(OptionalDouble.of(0.8), release(player, left(player)).charge(), "measured from the first start");
        charge(player, right(player));
        advance(61);
        assertTrue(charge(player, right(player)).started(), "a charge past its longest hold is replaced");
        advance(20);
        assertEquals(OptionalDouble.of(1), release(player, left(player)).charge());
    }

    @Test void belowTheMinimumPastTheLongestHoldOrFromAnotherSlotTheReleaseCancelsAndEndsIt() {
        charge(player, right(player));
        advance(5);
        assertEquals(new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "Released at 0.250, below the minimum of 0.500"),
            release(player, left(player)));
        advance(20);
        assertEquals(new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "No charge is running for this Item"),
            release(player, left(player)), "the early release ended the charge");
        charge(player, right(player));
        advance(61);
        assertEquals(new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "Held 61 ticks, past the maximum of 60"),
            release(player, left(player)));
        assertEquals(0, runtime.activeThrusts());
        // The same Item in the other hand is another stack in another slot.
        player.getInventory().setItemInOffHand(active.createItem(KEY, 1));
        charge(player, right(player));
        advance(20);
        assertEquals(new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "The charge was started from another slot"),
            release(player, click(player, Action.LEFT_CLICK_AIR, EquipmentSlot.OFF_HAND)));
        assertEquals(0, runtime.activeThrusts());
    }

    @Test void holdingWritesNothingToTheStackOrThePlayer() {
        var before = player.getInventory().getItemInMainHand().clone();
        float walkSpeed = player.getWalkSpeed();
        var keys = Set.copyOf(player.getPersistentDataContainer().getKeys());
        charge(player, right(player));
        advance(30);
        assertEquals(before, player.getInventory().getItemInMainHand(), "the stack is never rewritten");
        assertEquals(walkSpeed, player.getWalkSpeed(), "no movement change");
        assertEquals(keys, player.getPersistentDataContainer().getKeys(), "nothing reaches the player file");
        assertEquals(AbilityOutcome.APPLIED, release(player, left(player)).outcome());
        assertEquals(before, player.getInventory().getItemInMainHand());
        assertEquals(walkSpeed, player.getWalkSpeed());
    }

    @Test void everyLifecycleEndEndsTheCharge() throws Exception {
        ContentPlan republished = ContentRuntimeFixture.plan();
        Map<String, Consumer<PlayerMock>> endings = new LinkedHashMap<>();
        endings.put("slot change", who -> server.getPluginManager().callEvent(new PlayerItemHeldEvent(who, 0, 1)));
        endings.put("drop", who -> server.getPluginManager().callEvent(new PlayerDropItemEvent(who,
            who.getWorld().dropItem(who.getLocation(), new ItemStack(Material.STONE)))));
        endings.put("hand swap", who -> server.getPluginManager().callEvent(new PlayerSwapHandItemsEvent(who,
            new ItemStack(Material.AIR), who.getInventory().getItemInMainHand())));
        endings.put("the hand holds another item", who -> runtime.onEquipment(changed(who, EquipmentSlot.HAND,
            who.getInventory().getItemInMainHand(), new ItemStack(Material.STONE))));
        endings.put("logout", who -> runtime.onQuit(new PlayerQuitEvent(who, net.kyori.adventure.text.Component.empty())));
        endings.put("death", who -> runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(who,
            org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.GENERIC).build(), new ArrayList<>())));
        endings.put("world change", who -> runtime.onWorldChange(new PlayerChangedWorldEvent(who, who.getWorld())));
        endings.put("publication", who -> { runtime.replaceContent(republished); runtime.afterPublication(); });
        for (var ending : endings.entrySet()) {
            var who = holder();
            advance(1);
            assertTrue(charge(who, right(who)).started(), ending.getKey());
            assertEquals(1, runtime.activeThrusts(), ending.getKey());
            ending.getValue().accept(who);
            assertEquals(0, runtime.activeThrusts(), ending.getKey());
        }
        var last = holder();
        advance(1);
        charge(last, right(last));
        runtime.close();
        assertEquals(0, runtime.activeThrusts(), "module closure");
    }

    @Test void cancelledChangesAndAStackThatOnlyChangedKeepTheCharge() throws Exception {
        charge(player, right(player));
        var slot = new PlayerItemHeldEvent(player, 0, 1); slot.setCancelled(true);
        var drop = new PlayerDropItemEvent(player, player.getWorld().dropItem(player.getLocation(), new ItemStack(Material.STONE)));
        drop.setCancelled(true);
        var swap = new PlayerSwapHandItemsEvent(player, new ItemStack(Material.AIR), player.getInventory().getItemInMainHand());
        swap.setCancelled(true);
        for (var event : List.of(slot, drop, swap)) server.getPluginManager().callEvent(event);
        var held = player.getInventory().getItemInMainHand();
        var spent = held.clone(); spent.setAmount(2);
        runtime.onEquipment(changed(player, EquipmentSlot.HAND, held, spent));
        assertEquals(1, runtime.activeThrusts(), "nothing moved, and the hand still holds the Item");
        // MockBukkit never honours ignoreCancelled, so the handlers check it themselves; Paper honours the annotation.
        for (var handler : Map.of("onHeldSlot", PlayerItemHeldEvent.class, "onDrop", PlayerDropItemEvent.class,
                "onSwapHands", PlayerSwapHandItemsEvent.class).entrySet()) {
            var annotation = ItemExtensionRuntime.class.getMethod(handler.getKey(), handler.getValue()).getAnnotation(EventHandler.class);
            assertTrue(annotation.ignoreCancelled(), handler.getKey());
            assertEquals(EventPriority.MONITOR, annotation.priority(), handler.getKey());
        }
    }

    @Test void refusedSourcesStartNothingAndLeaveARunningCharge() {
        assertEquals(new Charged(AbilityOutcome.STALE, false, "The source no longer matches a live player's stack, slot and generation"),
            charge(player, UUID.randomUUID()));
        assertEquals(0, runtime.activeThrusts());
        charge(player, right(player));
        advance(20);
        var other = holder();
        assertEquals(AbilityOutcome.STALE, release(player, right(other)).outcome(), "another player's source");
        // A stack that changed since its click is no longer the observed one.
        var click = left(player);
        var changed = player.getInventory().getItemInMainHand().clone(); changed.setAmount(2);
        player.getInventory().setItemInMainHand(changed);
        assertEquals(AbilityOutcome.STALE, release(player, click).outcome());
        assertEquals(1, runtime.activeThrusts(), "refused releases leave the charge");
        advance(1);
        assertEquals(AbilityOutcome.APPLIED, release(player, left(player)).outcome());
    }

    @Test void aRevokedInvocationCannotStartOrEndACharge() {
        var source = right(player);
        assertThrows(IllegalStateException.class, () -> EffectInvocation.INSTANCE.invoke(() -> { throw new IllegalStateException("retired"); },
            () -> runtime.charge(new Charge(player.getUniqueId(), ITEM, source, 20, 0.5, 60))));
        assertEquals(0, runtime.activeThrusts());
        charge(player, source);
        advance(20);
        var release = left(player);
        assertThrows(IllegalStateException.class, () -> EffectInvocation.INSTANCE.invoke(() -> { throw new IllegalStateException("retired"); },
            () -> runtime.release(new Release(player.getUniqueId(), ITEM, release))));
        assertEquals(1, runtime.activeThrusts(), "the charge outlives a refused release");
    }

    @Test void aChargeOutlivesTheCallThatStartedItButNotItsExtensionScope() {
        var execution = new AtomicBoolean(true);
        assertTrue(inScope(execution, new AtomicBoolean(true), () -> charge(player, right(player))).started());
        // The charging program completed normally: its execution's authority is gone, its Extension is not.
        execution.set(false);
        advance(20);
        assertEquals(new Released(AbilityOutcome.APPLIED, OptionalDouble.of(1), "Released after 20 ticks"), release(player, left(player)));

        var retiring = new AtomicBoolean(true);
        inScope(new AtomicBoolean(true), retiring, () -> charge(player, right(player)));
        retiring.set(false);
        advance(20);
        assertEquals(new Released(AbilityOutcome.CANCELLED, OptionalDouble.empty(), "The Extension that started the charge was retired"),
            release(player, left(player)));
        assertEquals(0, runtime.activeThrusts(), "the release ended it without a thrust");

        // A held button repeating from a live Extension replaces a retired charge instead of keeping its start.
        var stale = new AtomicBoolean(true);
        inScope(new AtomicBoolean(true), stale, () -> charge(player, right(player)));
        advance(8);
        stale.set(false);
        assertTrue(inScope(new AtomicBoolean(true), new AtomicBoolean(true), () -> charge(player, right(player))).started());
        advance(10);
        assertEquals(OptionalDouble.of(0.5), release(player, left(player)).charge(), "measured from the live start");
    }

    /** A call as the host makes it: the execution's authority, and the Extension scope that outlives it. */
    private static <T> T inScope(AtomicBoolean execution, AtomicBoolean scope, java.util.function.Supplier<T> call) {
        return EffectInvocation.INSTANCE.invoke(() -> {
            if (!execution.get()) throw new IllegalStateException("Execution retired"); return kotlin.Unit.INSTANCE;
        }, () -> {
            if (!scope.get()) throw new IllegalStateException("Extension generation retired"); return kotlin.Unit.INSTANCE;
        }, call::get);
    }

    private PlayerMock holder() {
        var holder = server.addPlayer();
        holder.getInventory().setItemInMainHand(active.createItem(KEY, 1));
        return holder;
    }

    /** One physical click with the Item in {@code hand}, and the source Content captured for it. */
    private UUID click(PlayerMock who, Action action, EquipmentSlot hand) {
        int before = observed.size();
        server.getPluginManager().callEvent(new PlayerInteractEvent(who, action, who.getInventory().getItem(hand), null, BlockFace.SELF, hand));
        assertEquals(before + 1, observed.size(), "the click is observed");
        return observed.getLast().sourceId().orElseThrow();
    }

    private UUID right(PlayerMock who) { return click(who, Action.RIGHT_CLICK_AIR, EquipmentSlot.HAND); }
    private UUID left(PlayerMock who) { return click(who, Action.LEFT_CLICK_AIR, EquipmentSlot.HAND); }

    private Charged charge(PlayerMock who, UUID source) {
        return runtime.charge(new Charge(who.getUniqueId(), ITEM, source, 20, 0.5, 60)).getCompletion().toCompletableFuture().join();
    }

    private Released release(PlayerMock who, UUID source) {
        return runtime.release(new Release(who.getUniqueId(), ITEM, source)).getCompletion().toCompletableFuture().join();
    }

    private void advance(int ticks) { tick.addAndGet(ticks); }

    private static EntityEquipmentChangedEvent changed(Player player, EquipmentSlot slot, ItemStack before, ItemStack after) {
        var change = mock(EntityEquipmentChangedEvent.EquipmentChange.class);
        when(change.oldItem()).thenReturn(before);
        when(change.newItem()).thenReturn(after);
        return new EntityEquipmentChangedEvent(player, Map.of(slot, change));
    }
}
