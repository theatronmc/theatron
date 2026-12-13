package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import org.bukkit.Location;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

final class RegionTeleportActionTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void normalizesChorusTeleportAcrossPublishedPaperTargets() {
        assertEquals(RegionPolicy.StateRule.CHORUS_TELEPORT,
            RegionListener.teleportAction("CHORUS_FRUIT"));
        assertEquals(RegionPolicy.StateRule.CHORUS_TELEPORT,
            RegionListener.teleportAction("CONSUMABLE_EFFECT"));
        assertEquals(RegionPolicy.StateRule.ENDER_PEARL,
            RegionListener.teleportAction("ENDER_PEARL"));
        assertNull(RegionListener.teleportAction("PLUGIN"));
    }

    @Test
    void roleAwareEntryCannotBeBypassedByTeleport() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var player = MockBukkit.getMock().addPlayer("Guest");
        BoundaryProvider provider = new BoundaryProvider();
        Logger logger = Logger.getLogger("test");
        RegionRuntime runtime = new RegionRuntime(logger,
            new RegionPopulator(logger, () -> null), provider);
        runtime.replaceAll(List.of(region("inside"), region("shared"), region("left")));
        AtomicReference<RegionPolicy.StateRule> observed = new AtomicReference<>();
        AtomicReference<Set<String>> observedScope = new AtomicReference<>();
        RegionAuthorization authorization = new RegionAuthorization() {
            @Override public Result authorize(
                java.util.UUID actor,
                RegionPolicy.StateRule action,
                RegionProvider.Position target,
                Set<String> regionKeys
            ) {
                observed.set(action);
                observedScope.set(regionKeys);
                return Result.deny(Reason.ROLE_NOT_ALLOWED, "inside");
            }
        };
        RegionListener listener = new RegionListener(runtime, authorization, logger);
        PlayerTeleportEvent event = new PlayerTeleportEvent(player,
            new Location(world, 2, 64, 2), new Location(world, 12, 64, 2),
            PlayerTeleportEvent.TeleportCause.PLUGIN);

        listener.onTeleport(event);

        org.junit.jupiter.api.Assertions.assertTrue(event.isCancelled());
        assertEquals(RegionPolicy.StateRule.ENTRY, observed.get());
        assertEquals(Set.of("inside"), observedScope.get());
    }

    private static RuntimeRegion region(String key) {
        return new RuntimeRegion("direct:placement/" + key, key, "world", List.of(
            new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(20, 0),
            new RuntimeRegion.Vertex(20, 20), new RuntimeRegion.Vertex(0, 20)),
            null, null,
            null, 0, List.of(), com.apeyron.theatron.api.region.RegionPolicy.neutral());
    }

    private static final class BoundaryProvider implements RegionProvider {
        @Override public ApplyResult replace(Deployment deployment) {
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }
        @Override public List<String> containing(Position position) {
            return position.x() >= 10
                ? List.of("shared", "inside")
                : List.of("shared", "left");
        }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "teleport-boundary-test"; }
    }
}
