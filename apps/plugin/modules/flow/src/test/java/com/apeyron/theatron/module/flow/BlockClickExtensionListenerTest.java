package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Kind;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Occurrence;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.Logger;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;
import org.bukkit.event.Event.Result;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import static org.junit.jupiter.api.Assertions.*;

final class BlockClickExtensionListenerTest {
    private ServerMock server;
    @BeforeEach void start() { server = MockBukkit.mock(); }
    @AfterEach void stop() { MockBukkit.unmock(); }

    @Test void nativeClicksRespectHandAndBlockUseWithoutConflatingItemUse() {
        var world = server.addSimpleWorld("click-world");
        var block = world.getBlockAt(-3, 71, 4);
        block.setType(Material.STONE);
        var player = server.addPlayer();
        var plugin = MockBukkit.createMockPlugin();
        List<Occurrence> received = new ArrayList<>();
        try (var runtime = new BlockEventsExtensionRuntime(server::isPrimaryThread, Logger.getLogger("click-test"))) {
            runtime.subscribe(Kind.LEFT_CLICK, received::add);
            runtime.subscribe(Kind.RIGHT_CLICK, received::add);
            server.getPluginManager().registerEvents(new BlockEventsExtensionListener(runtime), plugin);
            for (Action action : List.of(Action.LEFT_CLICK_BLOCK, Action.RIGHT_CLICK_BLOCK)) {
                var event = new PlayerInteractEvent(player, action, new ItemStack(Material.STICK), block, BlockFace.UP, EquipmentSlot.HAND);
                event.setUseInteractedBlock(Result.DENY);
                event.setUseItemInHand(Result.ALLOW);
                int before = received.size();
                server.getPluginManager().callEvent(event);
                assertEquals(before, received.size(), "Block denial must win even when item use is allowed");
                assertEquals(Result.DENY, event.useInteractedBlock());
                event.setUseInteractedBlock(Result.DEFAULT);
                event.setUseItemInHand(Result.DENY);
                server.getPluginManager().callEvent(event);
                assertEquals(before + 1, received.size(), "Item denial alone does not forbid observing a block click");
                assertEquals(Result.DENY, event.useItemInHand());
                assertEquals(action == Action.LEFT_CLICK_BLOCK ? Kind.LEFT_CLICK : Kind.RIGHT_CLICK, received.getLast().kind());
                event.setCancelled(true);
                server.getPluginManager().callEvent(event);
                assertEquals(before + 1, received.size());
                for (EquipmentSlot hand : new EquipmentSlot[] { EquipmentSlot.OFF_HAND, null }) {
                    server.getPluginManager().callEvent(new PlayerInteractEvent(player, action, null, block, BlockFace.UP, hand));
                    assertEquals(before + 1, received.size(), "No duplicate off-hand or unknown-hand click");
                }
            }
            for (Action action : List.of(Action.LEFT_CLICK_AIR, Action.RIGHT_CLICK_AIR, Action.PHYSICAL)) {
                server.getPluginManager().callEvent(new PlayerInteractEvent(player, action, null, action == Action.PHYSICAL ? block : null, BlockFace.UP, EquipmentSlot.HAND));
            }
            assertEquals(2, received.size());
            block.setType(Material.DIRT);
            for (Occurrence occurrence : received) {
                assertEquals("minecraft:stone", occurrence.blockKey());
                assertEquals(world.getUID(), occurrence.position().worldId());
                assertEquals(-3, occurrence.position().x());
                assertEquals(71, occurrence.position().y());
                assertEquals(4, occurrence.position().z());
            }
        }
    }
}
