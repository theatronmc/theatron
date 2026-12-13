package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import org.bukkit.Material;
import org.bukkit.block.Chest;
import org.bukkit.event.EventHandler;
import org.bukkit.event.inventory.InventoryOpenEvent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionContainerAuthorizationTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void cancelsContainerOpenOnceUsingTheContainerTarget() {
        var world = MockBukkit.getMock().addSimpleWorld("backstage");
        var player = MockBukkit.getMock().addPlayer("Guest");
        player.teleport(new org.bukkit.Location(world, 50, 64, 50));
        var block = world.getBlockAt(8, 64, 9);
        block.setType(Material.CHEST);
        AtomicReference<com.apeyron.theatron.api.region.RegionProvider.Position> observed =
            new AtomicReference<>();
        RegionAuthorization authorization = (actor, action, target, scope) -> {
            observed.set(target);
            assertEquals(RegionPolicy.StateRule.CHEST_ACCESS, action);
            return RegionAuthorization.Result.deny(
                RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "backstage");
        };
        RegionListener listener = new RegionListener(
            null, authorization, Logger.getLogger("test"));
        InventoryOpenEvent event = new InventoryOpenEvent(
            player.openInventory(((Chest) block.getState()).getInventory()));

        listener.onInventoryOpen(event);

        assertTrue(event.isCancelled());
        assertEquals("backstage", observed.get().world());
        assertFalse(observed.get().x() == player.getLocation().getBlockX()
            && observed.get().z() == player.getLocation().getBlockZ());
    }

    @Test
    void leavesAnAllowedOrNativeCancelledContainerEventUntouched() throws Exception {
        EventHandler handler = RegionListener.class
            .getMethod("onInventoryOpen", InventoryOpenEvent.class)
            .getAnnotation(EventHandler.class);
        assertTrue(handler.ignoreCancelled());

        var world = MockBukkit.getMock().addSimpleWorld("public-container");
        var player = MockBukkit.getMock().addPlayer("Moderator");
        var block = world.getBlockAt(2, 64, 3);
        block.setType(Material.CHEST);
        InventoryOpenEvent event = new InventoryOpenEvent(
            player.openInventory(((Chest) block.getState()).getInventory()));
        RegionListener listener = new RegionListener(null,
            (actor, action, target, scope) -> RegionAuthorization.Result.allow(
                RegionAuthorization.Reason.ROLE_ALLOWED, "backstage"),
            Logger.getLogger("test"));

        listener.onInventoryOpen(event);

        assertFalse(event.isCancelled());
    }

    @Test
    void doesNotExpandChestAccessToPlayerHeldInterfacesSuchAsAnvils() {
        var player = MockBukkit.getMock().addPlayer("Builder");

        assertFalse(RegionListener.isContainerHolder(player));
    }

    @Test
    void recognizesEntityBackedInventoryHoldersWithoutTreatingPlayersAsContainers() {
        org.bukkit.inventory.InventoryHolder entityHolder =
            (org.bukkit.inventory.InventoryHolder) java.lang.reflect.Proxy.newProxyInstance(
                getClass().getClassLoader(),
                new Class<?>[] {
                    org.bukkit.inventory.InventoryHolder.class,
                    org.bukkit.entity.Entity.class,
                },
                (proxy, method, arguments) -> null);

        assertTrue(RegionListener.isContainerHolder(entityHolder));
    }
}
