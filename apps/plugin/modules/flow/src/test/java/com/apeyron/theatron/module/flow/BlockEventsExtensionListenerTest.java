package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Kind;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Occurrence;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.Logger;
import org.bukkit.Material;
import org.bukkit.event.HandlerList;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.ItemStack;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import static org.junit.jupiter.api.Assertions.*;

final class BlockEventsExtensionListenerTest {
    private ServerMock server;
    @BeforeEach void start() { server = MockBukkit.mock(); }
    @AfterEach void stop() { MockBukkit.unmock(); }

    @Test void paperDispatchNormalizesAcceptedEventsAndIgnoresCancelledOrDeniedPlacement() {
        var world = server.addSimpleWorld("world");
        var player = server.addPlayer();
        var block = world.getBlockAt(1, 70, 2);
        block.setType(Material.STONE);
        var position = new com.apeyron.theatron.api.world.BlockPosition(world.getUID(), 1, 70, 2);
        var plugin = MockBukkit.createMockPlugin();
        List<Occurrence> received = new ArrayList<>();
        try (var runtime = new BlockEventsExtensionRuntime(server::isPrimaryThread, Logger.getLogger("block-listener-test"))) {
            runtime.subscribe(Kind.BREAK, received::add);
            runtime.subscribe(Kind.PLACE, received::add);
            var listener = new BlockEventsExtensionListener(runtime);
            server.getPluginManager().registerEvents(listener, plugin);
            var cancelled = new BlockBreakEvent(block, player);
            cancelled.setCancelled(true);
            server.getPluginManager().callEvent(cancelled);
            assertTrue(received.isEmpty());
            server.getPluginManager().callEvent(new BlockBreakEvent(block, player));
            assertEquals(new Occurrence(Kind.BREAK, player.getUniqueId(), "minecraft:stone", position), received.getFirst());
            block.setType(Material.DIRT);
            assertEquals("minecraft:stone", received.getFirst().blockKey(), "Prior event is immutable after the block changes");
            var denied = new BlockPlaceEvent(block, block.getState(), block, new ItemStack(Material.DIRT), player, false, EquipmentSlot.HAND);
            server.getPluginManager().callEvent(denied);
            var cancelledPlace = new BlockPlaceEvent(block, block.getState(), block, new ItemStack(Material.DIRT), player, true, EquipmentSlot.HAND);
            cancelledPlace.setCancelled(true);
            server.getPluginManager().callEvent(cancelledPlace);
            assertEquals(1, received.size());
            class Preview extends BlockPlaceEvent implements com.apeyron.theatron.api.content.ContentPlacementPreflight {
                Preview(org.bukkit.block.Block targetBlock, org.bukkit.entity.Player actor) { super(targetBlock, targetBlock.getState(), targetBlock, new ItemStack(Material.DIRT), actor, true, EquipmentSlot.HAND); }
            }
            server.getPluginManager().callEvent(new Preview(block, player));
            assertEquals(1, received.size(), "Content protection queries must not emit completed placements");
            class RemovalPreview extends BlockBreakEvent implements com.apeyron.theatron.api.content.ContentRemovalPreflight {
                RemovalPreview(org.bukkit.block.Block targetBlock, org.bukkit.entity.Player actor) { super(targetBlock, actor); }
            }
            server.getPluginManager().callEvent(new RemovalPreview(block, player));
            assertEquals(1, received.size(), "Content's removal protection queries must not emit breaks");
            server.getPluginManager().callEvent(new BlockPlaceEvent(block, block.getState(), block, new ItemStack(Material.DIRT), player, true, EquipmentSlot.HAND));
            assertEquals(List.of(new Occurrence(Kind.BREAK, player.getUniqueId(), "minecraft:stone", position), new Occurrence(Kind.PLACE, player.getUniqueId(), "minecraft:dirt", position)), received);
            HandlerList.unregisterAll(listener);
            server.getPluginManager().callEvent(new BlockBreakEvent(block, player));
            assertEquals(2, received.size());
        }
    }
}
