package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.content.ItemEventsContract;
import com.apeyron.theatron.api.flow.FlowInvocationContract;
import com.apeyron.theatron.extensions.sdk.runtime.EventOccurrence;
import org.bukkit.Bukkit;
import org.bukkit.block.BlockFace;
import org.bukkit.event.Event;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;

/** Controls only the external Flow completion seam; Item observations/state are real. */
final class ItemProgramOwnershipTest {
    private static final String KEY = "theatron:lightning_sword";
    private record Invocation(String graph, EventOccurrence event, CompletableFuture<FlowInvocationContract.Result> result) {}
    private final List<Invocation> invocations = new ArrayList<>();
    private final List<Runnable> callbacks = new ArrayList<>();
    private final AtomicInteger tick = new AtomicInteger();
    private ActiveContentRuntime active;
    private ItemExtensionRuntime runtime;
    private PlayerMock player;
    private Runnable duringInvocation = () -> {};

    @BeforeEach void setup() throws Exception {
        MockBukkit.mock();
        var source = ContentRuntimeFixture.plan(); var item = source.items().get(KEY);
        var bindings = List.of(new ContentPlan.InteractionBinding("one", Optional.empty(), 0, false),
            new ContentPlan.InteractionBinding("two", Optional.empty(), 0, false));
        var bound = new ContentPlan.ItemDefinition(item.key(), item.carrierMaterial(), item.presentation(), item.components(),
            List.of(), item.persistentData(), bindings);
        var plan = new ContentPlan(source.acquiredDeploymentId(), source.presentationInputHash(), Map.of(KEY, bound), Map.of(),
            List.of(new ItemInteractionProgram(KEY, "one", "click", ItemEventsContract.Kind.INTERACT),
                new ItemInteractionProgram(KEY, "two", "click", ItemEventsContract.Kind.INTERACT)));
        active = new ActiveContentRuntime(StatefulContentFixture.items(), plan);
        runtime = new ItemExtensionRuntime(active, Bukkit::isPrimaryThread, tick::get, error -> fail(error));
        MockBukkit.getMock().getPluginManager().registerEvents(runtime, MockBukkit.createMockPlugin());
        player = MockBukkit.getMock().addPlayer(); player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        runtime.bindProgramHost((graph, root, event, journal) -> {
            assertEquals("click", root); assertNull(journal);
            var result = new CompletableFuture<FlowInvocationContract.Result>();
            invocations.add(new Invocation(graph, event, result)); duringInvocation.run();
            return result;
        }, new MainThread() {
            @Override public void execute(Runnable task) { callbacks.add(task); }
            @Override public Registration later(long delay, Runnable task) { throw new AssertionError("Content must not schedule graph nodes"); }
            @Override public Registration repeating(long delay, long period, Runnable task) { throw new AssertionError("No polling"); }
        });
    }

    @AfterEach void close() {
        if (runtime != null) runtime.close();
        if (active != null) active.close();
        MockBukkit.unmock();
    }

    @Test void unmatchedHandDoesNotReserveDefaultMainHandPrograms() {
        player.getInventory().setItemInOffHand(active.createItem(KEY, 2));
        var off = new PlayerInteractEvent(player, Action.RIGHT_CLICK_AIR, player.getInventory().getItemInOffHand(),
            null, BlockFace.SELF, EquipmentSlot.OFF_HAND);
        off.setUseItemInHand(Event.Result.ALLOW);
        runtime.onInteract(off);
        assertTrue(invocations.isEmpty());
        click(player);
        assertEquals(2, invocations.size());
    }

    @Test void callableRootsApplyExplicitTargetButtonAndHandBeforeInvocation() {
        var current = active.snapshot();
        runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(),
            current.items(), current.recipes(), List.of(
                new ItemInteractionProgram(KEY, "one", "click", ItemEventsContract.Kind.INTERACT,
                    new com.apeyron.theatron.api.content.ItemInteractionFilter("off", "right", "entity")),
                new ItemInteractionProgram(KEY, "two", "click", ItemEventsContract.Kind.INTERACT,
                    new com.apeyron.theatron.api.content.ItemInteractionFilter("main", "left", "block")))));
        runtime.afterPublication();
        player.getInventory().setItemInOffHand(active.createItem(KEY, 2));
        var target = MockBukkit.getMock().addPlayer();
        var block = player.getWorld().getBlockAt(3, 64, 3);
        block.setType(org.bukkit.Material.STONE);
        for (var hand : List.of(EquipmentSlot.HAND, EquipmentSlot.OFF_HAND)) {
            for (var action : List.of(Action.RIGHT_CLICK_AIR, Action.LEFT_CLICK_AIR, Action.RIGHT_CLICK_BLOCK, Action.LEFT_CLICK_BLOCK)) {
                var event = new PlayerInteractEvent(player, action, player.getInventory().getItem(hand),
                    action == Action.RIGHT_CLICK_BLOCK || action == Action.LEFT_CLICK_BLOCK ? block : null, BlockFace.UP, hand);
                event.setUseItemInHand(Event.Result.ALLOW); event.setUseInteractedBlock(Event.Result.ALLOW);
                runtime.onInteract(event); runtime.onInteract(event);
            }
            runtime.onInteractEntity(new org.bukkit.event.player.PlayerInteractEntityEvent(player, target, hand));
        }
        assertEquals(List.of("item:interaction/" + KEY + "/two", "item:interaction/" + KEY + "/one"),
            invocations.stream().map(Invocation::graph).toList());
    }

    @Test void differentBindingsAndPlayersRemainIndependent() {
        click(player); click(player); assertEquals(2, invocations.size());
        var other = MockBukkit.getMock().addPlayer(); other.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        click(other); assertEquals(4, invocations.size());
        invocations.getFirst().result().complete(FlowInvocationContract.Result.COMPLETED);
        drain(); click(player);
        assertEquals(5, invocations.size());
        assertEquals("item:interaction/theatron:lightning_sword/one", invocations.getLast().graph());
        assertEquals(player.getUniqueId(), invocations.getLast().event().getPlayerId());
        assertFalse(invocations.get(1).result().isDone());
    }

    @Test void everyPhysicalItemEventInvokesOnlyItsOwningRootAndAdmitsWithoutInventingAHeldItem() {
        var itemRef = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:item", KEY);
        for (var kind : ItemEventsContract.Kind.values()) {
            var current = active.snapshot();
            invocations.clear();
            runtime.replaceContent(new ContentPlan(current.acquiredDeploymentId(), current.presentationInputHash(),
                current.items(), current.recipes(), List.of(new ItemInteractionProgram(KEY, "one", "click", kind),
                    new ItemInteractionProgram(KEY, "two", "click", kind == ItemEventsContract.Kind.CONSUME
                        ? ItemEventsContract.Kind.PLACE : ItemEventsContract.Kind.CONSUME))));
            runtime.afterPublication();
            assertTrue(invocations.isEmpty(), "Synthetic retirement/reseed cannot invoke a program");
            tick.incrementAndGet();
            player.getInventory().setItemInMainHand(active.createItem(KEY, 2));
            trigger(kind);
            assertEquals(1, invocations.size(), kind.name());
            var call = invocations.getFirst();
            assertEquals("item:interaction/" + KEY + "/one", call.graph());
            var details = (com.apeyron.theatron.extensions.sdk.runtime.EntryValue.StructuredValue)
                call.event().getValues().get("theatron:item.details");
            var source = java.util.UUID.fromString(details.getValue().getAsJsonObject().get("sourceId").getAsString());
            if (kind != ItemEventsContract.Kind.INTERACT)
                player.getInventory().setItemInMainHand(new org.bukkit.inventory.ItemStack(org.bukkit.Material.STONE));
            var request = new com.apeyron.theatron.api.content.ItemInteractionContract.Request(player.getUniqueId(), itemRef, "one", source);
            assertEquals(com.apeyron.theatron.api.content.ItemInteractionContract.Result.ADMITTED,
                runtime.submit(request).getCompletion().toCompletableFuture().join(), kind.name());
            assertEquals(com.apeyron.theatron.api.content.ItemInteractionContract.Result.REPLAY,
                runtime.submit(request).getCompletion().toCompletableFuture().join(), kind.name());
            assertEquals(com.apeyron.theatron.api.content.ItemInteractionContract.Result.MISSING_BINDING,
                runtime.submit(new com.apeyron.theatron.api.content.ItemInteractionContract.Request(
                    player.getUniqueId(), itemRef, "two", source)).getCompletion().toCompletableFuture().join(), kind.name());
            call.result().complete(FlowInvocationContract.Result.COMPLETED); drain();
        }
    }

    private void trigger(ItemEventsContract.Kind kind) {
        var held = player.getInventory().getItemInMainHand().clone();
        var target = MockBukkit.getMock().addPlayer();
        var block = player.getWorld().getBlockAt(2, 64, 3);
        block.setType(org.bukkit.Material.STONE);
        switch (kind) {
            case INTERACT -> click(player);
            case HIT, KILL -> {
                var damage = new org.bukkit.event.entity.EntityDamageByEntityEvent(player, target,
                    org.bukkit.event.entity.EntityDamageEvent.DamageCause.ENTITY_ATTACK, 3);
                runtime.onHit(damage);
                if (kind == ItemEventsContract.Kind.KILL) {
                    target.setLastDamageCause(damage);
                    runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(target,
                        org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
                }
            }
            case PROJECTILE_HIT -> {
                var arrow = org.mockito.Mockito.spy(player.getWorld().spawn(player.getLocation(), org.bukkit.entity.Arrow.class));
                org.mockito.Mockito.doReturn(player).when(arrow).getShooter();
                runtime.onLaunch(new com.destroystokyo.paper.event.player.PlayerLaunchProjectileEvent(player, held, arrow));
                player.getInventory().setItemInMainHand(new org.bukkit.inventory.ItemStack(org.bukkit.Material.STONE));
                runtime.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(arrow, target));
            }
            case BREAK -> runtime.onBreak(new org.bukkit.event.block.BlockBreakEvent(block, player));
            case PLACE -> runtime.onPlace(new org.bukkit.event.block.BlockPlaceEvent(block, block.getState(), block,
                held, player, true, EquipmentSlot.HAND));
            case CONSUME -> {
                player.getInventory().setItemInMainHand(new org.bukkit.inventory.ItemStack(org.bukkit.Material.AIR));
                runtime.onConsume(new org.bukkit.event.player.PlayerItemConsumeEvent(player, held, EquipmentSlot.HAND));
            }
            case DROP -> runtime.onDrop(new org.bukkit.event.player.PlayerDropItemEvent(player,
                player.getWorld().dropItem(player.getLocation(), held)));
            case PICKUP -> runtime.onPickup(new org.bukkit.event.entity.EntityPickupItemEvent(player,
                player.getWorld().dropItem(player.getLocation(), held), 0));
            case EQUIP, UNEQUIP -> {
                var change = org.mockito.Mockito.mock(io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
                org.mockito.Mockito.when(change.oldItem()).thenReturn(new org.bukkit.inventory.ItemStack(org.bukkit.Material.AIR));
                org.mockito.Mockito.when(change.newItem()).thenReturn(held);
                runtime.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(EquipmentSlot.HEAD, change)));
                if (kind == ItemEventsContract.Kind.UNEQUIP) {
                    org.mockito.Mockito.when(change.oldItem()).thenReturn(held);
                    org.mockito.Mockito.when(change.newItem()).thenReturn(new org.bukkit.inventory.ItemStack(org.bukkit.Material.AIR));
                    runtime.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(EquipmentSlot.HEAD, change)));
                }
            }
        }
    }

    @Test void staleCompletionCannotReleaseNewSamePlayerBindingAfterRetirement() {
        click(player);
        invocations.getFirst().result().complete(FlowInvocationContract.Result.COMPLETED);
        runtime.onWorldChange(new PlayerChangedWorldEvent(player, player.getWorld()));
        assertTrue(invocations.get(1).result().isCancelled());
        click(player); assertEquals(4, invocations.size());
        drain(); click(player);
        assertEquals(4, invocations.size(), "Old completion must not unlock replacement reservation");
        assertFalse(invocations.get(2).result().isDone()); assertFalse(invocations.get(3).result().isDone());
    }

    @Test void retirementDuringInvocationCancelsLateAttachedFutureAndStopsCapturedObservation() {
        duringInvocation = () -> runtime.onWorldChange(new PlayerChangedWorldEvent(player, player.getWorld()));
        click(player);
        assertEquals(1, invocations.size(), "No later binding may use observation retired during invocation");
        assertTrue(invocations.getFirst().result().isCancelled());
        duringInvocation = () -> {};
        drain(); click(player); assertEquals(3, invocations.size());
    }

    @Test void publicationInvalidatesImmediatelyButDefersCancellationUntilAfterPublish() throws Exception {
        click(player);
        com.apeyron.theatron.api.runtime.RuntimePublicationGate.publish(() -> {
            runtime.replaceContent(active.snapshot());
            assertTrue(invocations.stream().noneMatch(call -> call.result().isDone()), "No cancellation callback inside publication gate");
        });
        click(player); assertEquals(2, invocations.size());
        runtime.afterPublication();
        assertTrue(invocations.stream().allMatch(call -> call.result().isCancelled()));
        click(player); assertEquals(4, invocations.size());
        drain(); click(player); assertEquals(4, invocations.size());
    }

    @Test void reentrantReplacementDuringRetirementCannotEnableUnfinalizedOwner() {
        click(player);
        invocations.getFirst().result().whenComplete((result, failure) -> runtime.replaceContent(active.snapshot()));
        runtime.replaceContent(active.snapshot());
        runtime.afterPublication();
        click(player);
        assertEquals(2, invocations.size(), "Reentrant replacement still awaits its own afterPublication");
        runtime.afterPublication(); click(player); assertEquals(4, invocations.size());
    }

    @Test void shutdownDuringInvocationCancelsLateFutureWithoutSecondBinding() {
        duringInvocation = runtime::close;
        click(player);
        assertEquals(1, invocations.size()); assertTrue(invocations.getFirst().result().isCancelled());
        drain(); click(player); assertEquals(1, invocations.size());
    }

    @Test void logoutAndDeathRetireOwnedCallsWithoutDependingOnHostNotifications() {
        click(player);
        runtime.onQuit(new org.bukkit.event.player.PlayerQuitEvent(player, net.kyori.adventure.text.Component.empty()));
        assertTrue(invocations.stream().allMatch(call -> call.result().isCancelled()));
        click(player); assertEquals(4, invocations.size());
        runtime.onDeath(new org.bukkit.event.entity.EntityDeathEvent(player,
            org.mockito.Mockito.mock(org.bukkit.damage.DamageSource.class), new ArrayList<>()));
        assertTrue(invocations.stream().allMatch(call -> call.result().isCancelled()));
    }

    @Test void boundedReservationsReleaseCapacityOnlyAfterCompletionIsObserved() {
        click(player);
        for (int index = 0; index < 15; index++) {
            var other = MockBukkit.getMock().addPlayer(); other.getInventory().setItemInMainHand(active.createItem(KEY, 2));
            click(other);
        }
        var overflow = MockBukkit.getMock().addPlayer(); overflow.getInventory().setItemInMainHand(active.createItem(KEY, 2));
        click(overflow); assertEquals(32, invocations.size());
        invocations.getFirst().result().complete(FlowInvocationContract.Result.COMPLETED);
        click(overflow); assertEquals(32, invocations.size());
        drain(); click(overflow); assertEquals(33, invocations.size());
        assertEquals(overflow.getUniqueId(), invocations.getLast().event().getPlayerId());
    }

    private void click(PlayerMock actor) {
        tick.incrementAndGet();
        var event = new PlayerInteractEvent(actor, Action.RIGHT_CLICK_AIR, actor.getInventory().getItemInMainHand(),
            null, BlockFace.SELF, EquipmentSlot.HAND);
        event.setUseItemInHand(Event.Result.ALLOW); MockBukkit.getMock().getPluginManager().callEvent(event);
    }

    private void drain() { var ready = List.copyOf(callbacks); callbacks.clear(); ready.forEach(Runnable::run); }
}
