package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import org.bukkit.Location;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Arrow;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionVehicleAuthorizationTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void resolvesThePlayerShooterUsedByVehicleDestructionAuthorization() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer("Guest");
        var arrow = org.mockito.Mockito.spy(world.spawn(new Location(world, 4, 64, 4), Arrow.class));
        org.mockito.Mockito.doReturn(player).when(arrow).getShooter();

        assertEquals(player, RegionListener.actor(arrow));
    }

    @Test
    void appliesRideAuthorizationToNonVehicleMounts() {
        var world = MockBukkit.getMock().addSimpleWorld("mount-world");
        var player = MockBukkit.getMock().addPlayer("Guest");
        var mount = MockBukkit.getMock().addPlayer("RideableNpc");
        mount.teleport(new Location(world, 4, 64, 4));
        RegionListener listener = new RegionListener(null, (actor, action, target, scope) -> {
            assertEquals(com.apeyron.theatron.api.region.RegionPolicy.StateRule.RIDE, action);
            return RegionAuthorization.Result.deny(
                RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "stable");
        }, java.util.logging.Logger.getLogger("test"));
        var event = new org.bukkit.event.entity.EntityMountEvent(player, mount);

        listener.onMount(event);

        assertTrue(event.isCancelled());
    }

    @Test
    void refusesAFurnitureSeatMountThroughTheRideRuleWhenTheServerRaisesTheMount() {
        var world = MockBukkit.getMock().addSimpleWorld("seat-world");
        var player = MockBukkit.getMock().addPlayer("Sitter");
        player.teleport(new Location(world, 4.5, 64, 6.5));
        // Content's furniture seat is an invisible marker armor stand: not a Vehicle, so mounting it is a ride.
        var seat = world.spawn(new Location(world, 4.5, 64.5, 4.5), ArmorStand.class, stand -> stand.setMarker(true));
        List<RegionPolicy.StateRule> asked = new ArrayList<>();
        RegionListener listener = new RegionListener(null, (actor, action, target, scope) -> {
            asked.add(action);
            return RegionAuthorization.Result.deny(RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "stable");
        }, java.util.logging.Logger.getLogger("test"));
        MockBukkit.getMock().getPluginManager().registerEvents(listener, MockBukkit.createMockPlugin());

        assertFalse(seat.addPassenger(player), "the mount event the server raises is refused");
        assertFalse(player.isInsideVehicle());
        assertEquals(List.of(RegionPolicy.StateRule.RIDE), asked);
    }
}
