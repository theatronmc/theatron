package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import org.bukkit.Location;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Boat;
import org.bukkit.entity.Entity;
import org.bukkit.entity.ItemFrame;
import org.bukkit.event.entity.EntityPlaceEvent;
import org.bukkit.event.hanging.HangingPlaceEvent;
import org.bukkit.event.player.PlayerBucketEmptyEvent;
import org.bukkit.event.player.PlayerBucketFillEvent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Placements that raise no BlockPlaceEvent answer to build/blockPlace (and a bucket fill to
 * build/blockBreak): USE is mechanism use only, so nothing else would stop them.
 */
final class RegionPlacementAuthorizationTest {
    private PlayerMock player;
    private Location at;
    private final List<RegionPolicy.StateRule> asked = new ArrayList<>();

    @BeforeEach
    void startServer() {
        MockBukkit.mock();
        var world = MockBukkit.getMock().addSimpleWorld("spawn");
        player = MockBukkit.getMock().addPlayer("Guest");
        at = new Location(world, 4, 64, 4);
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void pouringABucketIsAPlacement() {
        var event = mock(PlayerBucketEmptyEvent.class);
        when(event.getPlayer()).thenReturn(player);
        when(event.getBlock()).thenReturn(at.getBlock());

        listenerDenying(RegionPolicy.StateRule.BLOCK_PLACE).onBucketEmpty(event);

        verify(event).setCancelled(true);
        assertEquals(List.of(RegionPolicy.StateRule.BUILD, RegionPolicy.StateRule.BLOCK_PLACE), asked);
    }

    @Test
    void fillingABucketIsABreak() {
        var event = mock(PlayerBucketFillEvent.class);
        when(event.getPlayer()).thenReturn(player);
        when(event.getBlock()).thenReturn(at.getBlock());

        listenerDenying(RegionPolicy.StateRule.BLOCK_BREAK).onBucketFill(event);

        verify(event).setCancelled(true);
    }

    @Test
    void anItemFramePlacedByAPlayerIsAPlacement() {
        var event = mock(HangingPlaceEvent.class);
        var frame = mock(ItemFrame.class);
        when(frame.getLocation()).thenReturn(at);
        when(event.getPlayer()).thenReturn(player);
        when(event.getEntity()).thenReturn(frame);

        listenerDenying(RegionPolicy.StateRule.BUILD).onHangingPlace(event);

        verify(event).setCancelled(true);
    }

    @Test
    void anArmorStandIsAPlacementAndABoatStaysAVehicle() {
        var stand = entityPlace(mock(ArmorStand.class));
        listenerDenying(RegionPolicy.StateRule.BLOCK_PLACE).onEntityPlace(stand);
        verify(stand).setCancelled(true);

        asked.clear();
        var boat = entityPlace(mock(Boat.class));
        listenerDenying(RegionPolicy.StateRule.BLOCK_PLACE).onEntityPlace(boat);
        verify(boat, never()).setCancelled(true);
        assertEquals(List.of(RegionPolicy.StateRule.VEHICLE_PLACE), asked);
    }

    private EntityPlaceEvent entityPlace(Entity entity) {
        when(entity.getLocation()).thenReturn(at);
        var event = mock(EntityPlaceEvent.class);
        when(event.getPlayer()).thenReturn(player);
        when(event.getEntity()).thenReturn(entity);
        return event;
    }

    private RegionListener listenerDenying(RegionPolicy.StateRule... rules) {
        Set<RegionPolicy.StateRule> refused = Set.of(rules);
        return new RegionListener(null, (actor, action, target, scope) -> {
            asked.add(action);
            return refused.contains(action)
                ? RegionAuthorization.Result.deny(RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "spawn")
                : RegionAuthorization.Result.allow(RegionAuthorization.Reason.ROLE_ALLOWED, "spawn");
        }, Logger.getLogger("test"));
    }
}
