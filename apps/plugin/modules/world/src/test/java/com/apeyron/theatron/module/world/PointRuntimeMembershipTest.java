package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.WorldPoint;
import com.apeyron.theatron.api.world.WorldPointMembershipTransition;
import com.google.gson.JsonObject;
import org.bukkit.Location;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class PointRuntimeMembershipTest {
    private PointRuntime runtime;
    private org.bukkit.World world;
    private org.mockbukkit.mockbukkit.entity.PlayerMock player;

    @BeforeEach void startServer() {
        MockBukkit.mock();
        world = MockBukkit.getMock().addSimpleWorld("world");
        player = MockBukkit.getMock().addPlayer("Ada");
        runtime = new PointRuntime(Logger.getAnonymousLogger(), null);
        runtime.replaceAll(List.of(new WorldPoint("point:fontana", "poi", "Fontana", "world", 0, 0, 64, new JsonObject())));
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test void emitsHorizontalFourBlockEntryOnceAndRearmsAfterExit() {
        List<WorldPointMembershipTransition> transitions = new ArrayList<>();
        runtime.onMembership(4, transitions::add);

        player.teleport(new Location(world, 4.5, 200, 0.5));
        runtime.tick();
        runtime.tick();
        player.teleport(new Location(world, 4.6, 64, 0.5));
        runtime.tick();
        player.teleport(new Location(world, 0.5, -20, 0.5));
        runtime.tick();

        assertEquals(Set.of("point:fontana"), transitions.get(0).entered());
        assertEquals(Set.of("point:fontana"), transitions.get(1).exited());
        assertEquals(Set.of("point:fontana"), transitions.get(2).entered());
        assertEquals(3, transitions.size());
    }

    @Test void ignoresOtherWorldAndStopsAfterRegistrationCloses() {
        List<WorldPointMembershipTransition> transitions = new ArrayList<>();
        Registration registration = runtime.onMembership(4, transitions::add);
        var other = MockBukkit.getMock().addSimpleWorld("other");

        player.teleport(new Location(other, 0.5, 64, 0.5));
        runtime.tick();
        registration.close();
        player.teleport(new Location(world, 0.5, 64, 0.5));
        runtime.tick();

        assertEquals(List.of(), transitions);
    }
}
