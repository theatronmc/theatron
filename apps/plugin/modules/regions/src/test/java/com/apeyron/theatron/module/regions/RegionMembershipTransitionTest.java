package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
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

final class RegionMembershipTransitionTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void scopesBoundaryAuthorizationToOnlyEnteredAndExitedRegions() {
        Set<String> before = Set.of("left", "shared");
        Set<String> after = Set.of("entered", "shared");

        assertEquals(Set.of("entered"), RegionListener.entered(before, after));
        assertEquals(Set.of("left"), RegionListener.left(before, after));
    }

    @Test
    void calculatesAndPublishesOneSharedEnterInsideExitSequence() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer("Ada");
        player.teleport(new Location(world, 4, 64, 4));
        MutableProvider provider = new MutableProvider();
        RegionRuntime runtime = new RegionRuntime(Logger.getLogger("test"),
            new RegionPopulator(Logger.getLogger("test"), () -> null), provider);
        runtime.replaceAll(List.of(new RuntimeRegion(
            "direct:placement/" + "piazza", "piazza", "world",
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(16, 0),
                new RuntimeRegion.Vertex(16, 16), new RuntimeRegion.Vertex(0, 16)),
            null, null, null, 0, List.of(), com.apeyron.theatron.api.region.RegionPolicy.neutral())));
        List<RuntimeRegionRuntime.MembershipTransition> transitions = new ArrayList<>();
        var registration = runtime.onMembership(transitions::add);

        provider.current = List.of("piazza");
        runtime.updateMembership(player, player.getLocation());
        runtime.updateMembership(player, player.getLocation());
        provider.current = List.of();
        runtime.updateMembership(player, player.getLocation());
        registration.close();
        runtime.updateMembership(player, player.getLocation());

        assertEquals(3, transitions.size());
        assertEquals(Set.of("piazza"), transitions.get(0).current());
        assertEquals(Set.of("piazza"), transitions.get(0).entered());
        assertEquals(Set.of(), transitions.get(0).exited());
        assertEquals(Set.of(), transitions.get(1).entered());
        assertEquals(Set.of(), transitions.get(1).exited());
        assertEquals(Set.of(), transitions.get(2).current());
        assertEquals(Set.of("piazza"), transitions.get(2).exited());
    }

    @Test
    void applyingTheSameSliceIsIdempotentAndRemovingItPublishesOneExit() {
        var world = MockBukkit.getMock().getWorld("world");
        if (world == null) world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer("Grace");
        player.teleport(new Location(world, 4, 64, 4));
        MutableProvider provider = new MutableProvider();
        RegionRuntime runtime = new RegionRuntime(Logger.getLogger("test"),
            new RegionPopulator(Logger.getLogger("test"), () -> null), provider);
        RuntimeRegion region = new RuntimeRegion("direct:placement/" + "piazza", "piazza", "world",
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(16, 0),
                new RuntimeRegion.Vertex(16, 16), new RuntimeRegion.Vertex(0, 16)),
            null, null, null, 0, List.of(), com.apeyron.theatron.api.region.RegionPolicy.neutral());
        runtime.replaceAll(List.of(region));
        List<RuntimeRegionRuntime.MembershipTransition> transitions = new ArrayList<>();
        runtime.onMembership(transitions::add);

        provider.current = List.of("piazza");
        runtime.updateMembership(player, player.getLocation());
        runtime.replaceAll(List.of(region));
        assertEquals(1, transitions.size());
        runtime.replaceAll(List.of());

        assertEquals(3, transitions.size());
        assertEquals(RuntimeRegionRuntime.MembershipCause.REPLACEMENT, transitions.get(1).cause());
        assertEquals(RuntimeRegionRuntime.MembershipCause.BASELINE, transitions.get(2).cause());
        assertEquals(Set.of("piazza"), transitions.get(0).entered());
        assertEquals(Set.of("piazza"), transitions.get(1).exited());
    }

    @Test
    void publicationBaselinesOccupantsAndOnlyLaterMovementIsGameplay() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer();
        player.teleport(new Location(world, 4, 64, 4));
        MutableProvider provider = new MutableProvider();
        provider.current = List.of("square");
        RegionRuntime runtime = new RegionRuntime(Logger.getLogger("test"),
            new RegionPopulator(Logger.getLogger("test"), () -> null), provider);
        List<RuntimeRegionRuntime.MembershipTransition> transitions = new ArrayList<>();
        runtime.onMembership(transitions::add);
        RuntimeRegion region = new RuntimeRegion("direct:placement/square", "square", "world",
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(8, 0),
                new RuntimeRegion.Vertex(8, 8), new RuntimeRegion.Vertex(0, 8)),
            null, null, null, 0, List.of(), com.apeyron.theatron.api.region.RegionPolicy.neutral());
        var events = new RegionEventsRuntime(runtime::resourceKeyForRegion, name -> world.getUID(),
            () -> true, Logger.getLogger("membership-extension-test"));
        var gameplay = new ArrayList<com.apeyron.theatron.api.region.RegionEventsContract.Occurrence>();
        var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:region", "direct:placement/square");
        events.subscribe(com.apeyron.theatron.api.region.RegionEventsContract.Kind.ENTER, reference, gameplay::add);
        events.subscribe(com.apeyron.theatron.api.region.RegionEventsContract.Kind.EXIT, reference, gameplay::add);
        runtime.onMembership(events::membership);
        provider.unavailable = true;
        org.junit.jupiter.api.Assertions.assertThrows(IllegalStateException.class,
            () -> runtime.replaceAll(List.of(region)));
        org.junit.jupiter.api.Assertions.assertNull(runtime.regionKeyForResource("direct:placement/square"));
        provider.unavailable = false;
        runtime.replaceAll(List.of(region));
        assertEquals(RuntimeRegionRuntime.MembershipCause.BASELINE, transitions.getFirst().cause());
        assertEquals(Set.of("square"), transitions.getFirst().entered());
        assertEquals(false, transitions.getFirst().isGameplay());
        assertEquals(List.of(), gameplay);
        runtime.updateMembership(player, player.getLocation());
        assertEquals(Set.of(), transitions.getLast().entered(), "the first tick must not replay entry");
        provider.current = List.of();
        runtime.updateMembership(player, player.getLocation());
        assertEquals(true, transitions.getLast().isGameplay());
        assertEquals(Set.of("square"), transitions.getLast().exited());
        provider.current = List.of("square");
        runtime.updateMembership(player, player.getLocation());
        assertEquals(Set.of("square"), transitions.getLast().entered());

        assertEquals(List.of(com.apeyron.theatron.api.region.RegionEventsContract.Kind.EXIT,
            com.apeyron.theatron.api.region.RegionEventsContract.Kind.ENTER),
            gameplay.stream().map(com.apeyron.theatron.api.region.RegionEventsContract.Occurrence::kind).toList());
        assertEquals(reference, gameplay.getFirst().region());

        for (var cause : List.of(RuntimeRegionRuntime.MembershipCause.DEATH,
                RuntimeRegionRuntime.MembershipCause.DISCONNECT)) {
            runtime.clearMembership(player, cause);
            assertEquals(cause, transitions.getLast().cause());
            assertEquals(false, transitions.getLast().isGameplay());
            runtime.updateMembership(player, player.getLocation());
        }
        runtime.clearMembershipInWorld("world");
        assertEquals(RuntimeRegionRuntime.MembershipCause.WORLD_UNLOAD, transitions.getLast().cause());
        runtime.updateMembership(player, player.getLocation());
        runtime.close();
        assertEquals(RuntimeRegionRuntime.MembershipCause.SHUTDOWN, transitions.getLast().cause());
    }

    private static final class MutableProvider implements RegionProvider {
        private List<String> current = List.of();
        private boolean unavailable;

        @Override public ApplyResult replace(Deployment deployment) { return durable(); }
        @Override public List<String> containing(Position position) {
            if (unavailable) throw new IllegalStateException("native provider unavailable");
            return current;
        }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "membership-test"; }

        private static ApplyResult durable() {
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }
    }
}
