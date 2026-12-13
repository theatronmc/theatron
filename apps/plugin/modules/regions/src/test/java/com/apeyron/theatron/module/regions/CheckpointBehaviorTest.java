package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.google.gson.JsonObject;
import org.bukkit.Location;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class CheckpointBehaviorTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void disabledCheckpointDoesNotMutateRespawnAndEnabledEntryIsIdempotent() {
        var world = MockBukkit.getMock().addSimpleWorld("checkpoints");
        var player = MockBukkit.getMock().addPlayer("Ada-checkpoint");
        Location original = new Location(world, 40, 70, 40);
        player.setRespawnLocation(original, true);
        player.teleport(new Location(world, 4, 64, 4));
        MutableProvider provider = new MutableProvider();
        RegionRuntime runtime = runtime(provider);

        runtime.replaceAll(List.of(region("disabled", world.getName(), false)));
        provider.current = List.of("disabled");
        runtime.updateMembership(player, player.getLocation());
        assertEquals(original, player.getRespawnLocation());

        runtime.replaceAll(List.of(region("enabled", world.getName(), true)));
        provider.current = List.of("enabled");
        Location checkpoint = new Location(world, 6, 65, 6);
        player.teleport(checkpoint);
        runtime.updateMembership(player, checkpoint);
        assertEquals(checkpoint, player.getRespawnLocation());
        runtime.updateMembership(player, checkpoint);
        assertEquals(checkpoint, player.getRespawnLocation());
    }

    private static RuntimeRegion region(String key, String world, boolean setSpawn) {
        JsonObject config = new JsonObject();
        config.addProperty("setSpawn", setSpawn);
        return new RuntimeRegion("direct:placement/" + key, key, world,
            List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(8, 0),
                new RuntimeRegion.Vertex(8, 8), new RuntimeRegion.Vertex(0, 8)),
            null, null, null, 0,
            List.of(new RuntimeRegion.RuntimeRegionModule("spawn-checkpoint", "checkpoint", config)), com.apeyron.theatron.api.region.RegionPolicy.neutral());
    }

    private static RegionRuntime runtime(MutableProvider provider) {
        return new RegionRuntime(Logger.getLogger("test"),
            new RegionPopulator(Logger.getLogger("test"), () -> null), provider);
    }

    private static final class MutableProvider implements RegionProvider {
        private List<String> current = List.of();
        @Override public ApplyResult replace(Deployment deployment) { return durable(); }
        @Override public List<String> containing(Position position) { return current; }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "checkpoint-test"; }
        private static ApplyResult durable() {
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }
    }
}
