package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.*;
import com.apeyron.theatron.api.story.StoryState;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.Material;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.block.BlockFace;
import org.bukkit.event.entity.EntityPickupItemEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.util.*;
import java.util.concurrent.*;
import java.util.logging.Logger;
import static org.junit.jupiter.api.Assertions.*;

final class GameplayEventAdaptersTest {
    @org.junit.jupiter.api.io.TempDir java.nio.file.Path directory;
    @Test
    void blockBreakAdapterRoutesOnlyMatchingMaterial() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var body = WorkflowTestHarness.body("event.block-break", "block.break", "\"blockKey\":\"minecraft:stone\"");
            h.publish(body);
            var listener = new GameplayEventListener(h.router);
            var block = player.getWorld().getBlockAt(2, 64, 3);
            block.setType(Material.DIRT);
            listener.onBlockBreak(new BlockBreakEvent(block, player));
            block.setType(Material.STONE);
            listener.onBlockBreak(new BlockBreakEvent(block, player));
            assertEquals(1, h.calls.size());
            assertEquals(player.getUniqueId(), h.calls.getFirst().event().getPlayerId());
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void blockPlaceAdapterRoutesOnlyMatchingPlacedMaterial() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var body = WorkflowTestHarness.body("event.block-place", "block.place", "\"blockKey\":\"minecraft:stone\"");
            h.publish(body);
            var listener = new GameplayEventListener(h.router);
            var block = player.getWorld().getBlockAt(4, 64, 5);
            var previous = block.getState();
            block.setType(Material.DIRT);
            listener.onBlockPlace(new BlockPlaceEvent(block, previous, block, new ItemStack(Material.DIRT), player, true, EquipmentSlot.HAND));
            block.setType(Material.STONE);
            listener.onBlockPlace(new BlockPlaceEvent(block, previous, block, new ItemStack(Material.STONE), player, true, EquipmentSlot.HAND));
            assertEquals(1, h.calls.size());
            assertEquals(player.getUniqueId(), h.calls.getFirst().event().getPlayerId());
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void blockInteractionAdapterFiltersClickAndIgnoresOffHandDuplicate() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var body = WorkflowTestHarness.body("event.block-interaction", "block.interact", "\"blockKey\":\"minecraft:stone\",\"interaction\":\"right-click\"");
            h.publish(body);
            var listener = new GameplayEventListener(h.router);
            var block = player.getWorld().getBlockAt(6, 64, 7);
            block.setType(Material.STONE);
            listener.onBlockInteraction(new PlayerInteractEvent(player, Action.LEFT_CLICK_BLOCK, new ItemStack(Material.STICK), block, BlockFace.UP, EquipmentSlot.HAND));
            listener.onBlockInteraction(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, new ItemStack(Material.STICK), block, BlockFace.UP, EquipmentSlot.OFF_HAND));
            listener.onBlockInteraction(new PlayerInteractEvent(player, Action.RIGHT_CLICK_BLOCK, new ItemStack(Material.STICK), block, BlockFace.UP, EquipmentSlot.HAND));
            assertEquals(1, h.calls.size());
            assertEquals(player.getUniqueId(), h.calls.getFirst().event().getPlayerId());
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void nativeProjectileHitRoutesWhenContentDoesNotOwnProjectile() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var body = WorkflowTestHarness.body("event.projectile-hit-block", "projectile.hit-block", "\"blockKey\":\"minecraft:stone\"");
            h.publish(body);
            var listener = new GameplayEventListener(h.router);
            var arrow = org.mockito.Mockito.spy(player.getWorld().spawn(player.getLocation(), org.bukkit.entity.Arrow.class));
            org.mockito.Mockito.doReturn(player).when(arrow).getShooter();
            var block = player.getWorld().getBlockAt(8, 64, 8);
            block.setType(Material.STONE);
            listener.onProjectileHit(new org.bukkit.event.entity.ProjectileHitEvent(arrow, null, block, BlockFace.UP));
            assertEquals(1, h.calls.size());
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void nativeEquipmentChangesEmitEquipTriggerWithoutContentAdapter() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var body = WorkflowTestHarness.body("event.item-equip", "item.equip", "\"itemKey\":\"minecraft:diamond_helmet\"");
            h.publish(body);
            var listener = new GameplayEventListener(h.router);
            var change = org.mockito.Mockito.mock(io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
            org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.AIR));
            org.mockito.Mockito.when(change.newItem()).thenReturn(new ItemStack(Material.DIAMOND_HELMET));
            listener.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(EquipmentSlot.HEAD, change)));
            assertEquals(1, h.calls.size());
            org.mockito.Mockito.when(change.oldItem()).thenReturn(new ItemStack(Material.DIAMOND_HELMET));
            listener.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(EquipmentSlot.HEAD, change)));
            assertEquals(1, h.calls.size(), "Same identity must not generate equipment progress");
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void equipmentRoutesOnlyVanillaSidesAcrossAllPlayerSlots() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var provider = org.mockito.Mockito.mock(com.apeyron.theatron.api.content.ContentProvider.class);
            org.mockito.Mockito.when(provider.itemKeys()).thenReturn(Set.of("item:custom"));
            org.mockito.Mockito.when(provider.itemKey(org.mockito.ArgumentMatchers.any())).thenAnswer(call -> {
                ItemStack stack = call.getArgument(0);
                return stack != null && stack.getType() == Material.PAPER ? "item:custom" : null;
            });
            var slots = Map.of(EquipmentSlot.HAND, "main_hand", EquipmentSlot.OFF_HAND, "off_hand",
                EquipmentSlot.HEAD, "head", EquipmentSlot.CHEST, "chest", EquipmentSlot.LEGS, "legs", EquipmentSlot.FEET, "feet");
            for (var slot : slots.entrySet()) for (String type : List.of("equip", "unequip")) {
                try (var h = new WorkflowTestHarness(directory.resolve(slot.getValue() + type))) {
                    h.publish(WorkflowTestHarness.body("event.item-" + type, "item." + type,
                        "\"equipmentSlot\":\"" + slot.getValue() + "\",\"amount\":1"));
                    var listener = new GameplayEventListener(h.router, () -> provider);
                    var change = org.mockito.Mockito.mock(io.papermc.paper.event.entity.EntityEquipmentChangedEvent.EquipmentChange.class);
                    var vanilla = new ItemStack(Material.STONE);
                    var custom = new ItemStack(Material.PAPER);
                    var empty = new ItemStack(Material.AIR);
                    ItemStack[][] transitions = {{empty, vanilla}, {vanilla, custom}, {custom, vanilla},
                        {vanilla, empty}, {empty, custom}, {custom, empty}, {custom, custom},
                        {vanilla, new ItemStack(Material.STONE, 2)}};
                    int[] expected = type.equals("equip") ? new int[] {1, 1, 2, 2, 2, 2, 2, 2}
                        : new int[] {0, 1, 1, 2, 2, 2, 2, 2};
                    for (int index = 0; index < transitions.length; index++) {
                        org.mockito.Mockito.when(change.oldItem()).thenReturn(transitions[index][0]);
                        org.mockito.Mockito.when(change.newItem()).thenReturn(transitions[index][1]);
                        listener.onEquipment(new io.papermc.paper.event.entity.EntityEquipmentChangedEvent(player, Map.of(slot.getKey(), change)));
                        assertEquals(expected[index], h.calls.size(), slot.getValue() + ":" + type + ":" + index);
                    }
                }
            }
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void adapterRestartDoesNotReuseJoinIdsAndPartialPickupsRemainDistinct() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var join = WorkflowTestHarness.body("event.player-join", "player.join", "\"unused\":null");
            h.publish(join);
            new GameplayEventListener(h.router).onJoin(new PlayerJoinEvent(player, net.kyori.adventure.text.Component.empty()));
            new GameplayEventListener(h.router).onJoin(new PlayerJoinEvent(player, net.kyori.adventure.text.Component.empty()));
            assertEquals(2, h.calls.size());
            var pickup = WorkflowTestHarness.body("event.item-pickup", "item.pickup", "\"itemKey\":\"minecraft:stone\",\"amount\":null");
            h.publish(pickup);
            var item = player.getWorld().dropItem(player.getLocation(), new ItemStack(Material.STONE, 8));
            var listener = new GameplayEventListener(h.router);
            listener.onItemPickup(new EntityPickupItemEvent(player, item, 4));
            item.setItemStack(new ItemStack(Material.STONE, 4));
            listener.onItemPickup(new EntityPickupItemEvent(player, item, 0));
            assertEquals(4, h.calls.size());
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void providerNeutralNpcAndRegionOccurrencesReachOnlyTheirMatchingSubscriptions() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var npc = WorkflowTestHarness.body("event.npc-interaction", "npc.interaction", "\"npcKey\":\"npc:guide\"");
            h.publish(npc);
            h.router.npcInteraction(new com.apeyron.theatron.api.flow.FlowTriggerRuntime.NpcInteraction(player.getUniqueId(), "npc:other", "npc-0"));
            var occurrence = new com.apeyron.theatron.api.flow.FlowTriggerRuntime.NpcInteraction(player.getUniqueId(), "npc:guide", "npc-1");
            h.router.npcInteraction(occurrence); h.router.npcInteraction(occurrence);
            assertEquals(1, h.calls.size());
            var region = WorkflowTestHarness.body("event.region-enter", "region.enter", "\"regionKey\":\"region:gate\"");
            h.publish(region);
            h.router.regionMembership(new com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipTransition(player.getUniqueId(), null, Set.of("region:gate"), Set.of("region:gate"), Set.of(), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.OBSERVATION));
            h.router.regionMembership(new com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipTransition(player.getUniqueId(), null, Set.of(), Set.of(), Set.of("region:gate"), com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.OBSERVATION));
            for (var cause : com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.values()) {
                if (cause == com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipCause.OBSERVATION) continue;
                h.router.regionMembership(new com.apeyron.theatron.api.region.RuntimeRegionRuntime.MembershipTransition(
                    player.getUniqueId(), null, Set.of("region:gate"), Set.of("region:gate"), Set.of("region:gate"), cause));
            }
            assertEquals(2, h.calls.size(), "exit and lifecycle state are not routed to enter subscribers");
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }

    @Test
    void paperKillAndRespawnAdaptersPreserveAttributionFiltersAndOccurrenceIdentity() throws Exception {
        MockBukkit.mock();
        try {
            var player = MockBukkit.getMock().addPlayer();
            var h = new WorkflowTestHarness(directory);
            var listener = new GameplayEventListener(h.router);
            var kill = WorkflowTestHarness.body("event.entity-kill", "entity.kill", "\"entityType\":\"minecraft:zombie\"");
            h.publish(kill);
            var zombie = (org.mockbukkit.mockbukkit.entity.LivingEntityMock) player.getWorld().spawnEntity(player.getLocation(), org.bukkit.entity.EntityType.ZOMBIE);
            zombie.setKiller(player);
            var source = org.bukkit.damage.DamageSource.builder(org.bukkit.damage.DamageType.PLAYER_ATTACK).withCausingEntity(player).build();
            var death = new org.bukkit.event.entity.EntityDeathEvent(zombie, source, List.of());
            listener.onEntityDeath(death); listener.onEntityDeath(death);
            assertEquals(1, h.calls.size());
            assertEquals(player.getUniqueId(), h.calls.getFirst().event().getPlayerId());
            zombie.setKiller(null);
            listener.onEntityDeath(new org.bukkit.event.entity.EntityDeathEvent(zombie, source, List.of()));
            assertEquals(1, h.calls.size());
            var respawn = WorkflowTestHarness.body("event.player-respawn", "player.respawn", "\"unused\":null");
            h.publish(respawn);
            listener.onRespawn(new org.bukkit.event.player.PlayerRespawnEvent(player, player.getLocation(), false));
            new GameplayEventListener(h.router).onRespawn(new org.bukkit.event.player.PlayerRespawnEvent(player, player.getLocation(), false));
            assertEquals(3, h.calls.size());
            h.router.close();
        } finally { MockBukkit.unmock(); }
    }
}
