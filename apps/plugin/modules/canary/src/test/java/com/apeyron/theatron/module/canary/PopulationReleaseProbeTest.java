package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PopulationReleaseProbeTest {
    @Test
    void appliesTwoPopulationModulesWithIndependentProfilesAndPatrol() {
        CapturingRegions regions = new CapturingRegions();
        CapturingNpcs npcs = new CapturingNpcs();

        PopulationReleaseProbe.run(regions);

        RuntimeRegion region = regions.snapshot().getFirst();
        assertEquals(PopulationReleaseProbe.REGION_KEY, region.key());
        assertEquals(List.of("release-probe:population-west", "release-probe:population-east"),
            region.modules().stream().map(RuntimeRegion.RuntimeRegionModule::id).toList());
        assertEquals(1, region.modules().getFirst().config().get("count").getAsInt());
        var inhabitant = region.modules().getFirst().config().getAsJsonArray("inhabitants").get(0).getAsJsonObject();
        assertEquals("patrol", inhabitant.get("movement").getAsString());
        assertEquals(2, inhabitant.getAsJsonObject("patrol").getAsJsonArray("points").size());

        assertTrue(PopulationReleaseProbe.observe(regions, npcs).isEmpty());
        npcs.ready = true;
        npcs.deployment = deployment();
        assertEquals(new PopulationReleaseProbe.Observation(2, 2, 2),
            PopulationReleaseProbe.observe(regions, npcs).orElseThrow());
    }

    @Test
    void refusesToCertifyWhenTheProjectedPatrolIsMissing() {
        CapturingRegions regions = new CapturingRegions();
        PopulationReleaseProbe.run(regions);
        CapturingNpcs npcs = new CapturingNpcs();
        npcs.ready = true;
        NpcProvider.Deployment valid = deployment();
        npcs.deployment = new NpcProvider.Deployment(List.of(
            valid.definitions().getFirst(),
            new NpcProvider.Definition(2, "east", "east", "minecraft:player", "persistent", null, true, 0,
                Map.of(), List.of(), Map.of())), List.of(
            valid.placements().getFirst(),
            new NpcProvider.Placement("east", "east", "world", new NpcProvider.Position(22, 80d, 6, 0, 0), Map.of())
        ));

        assertTrue(PopulationReleaseProbe.observe(regions, npcs).isEmpty());
    }

    private static NpcProvider.Deployment deployment() {
        JsonArray waypoints = new JsonArray();
        waypoints.add(new JsonObject());
        waypoints.add(new JsonObject());
        NpcProvider.PropertyValue patrol = new NpcProvider.PropertyValue("list", waypoints);
        return new NpcProvider.Deployment(
            List.of(definition("west", patrol), definition("east", patrol)),
            List.of(
                new NpcProvider.Placement("west", "west", "world", new NpcProvider.Position(18, 80d, 2, 0, 0),
                    Map.of()),
                new NpcProvider.Placement("east", "east", "world", new NpcProvider.Position(22, 80d, 6, 0, 0),
                    Map.of())
            ));
    }

    private static NpcProvider.Definition definition(String id, NpcProvider.PropertyValue patrol) {
        return new NpcProvider.Definition(2, id, id, "minecraft:player", "persistent", null, true, 0,
            Map.of("theatron:npc.navigation.waypoints", patrol), List.of(), Map.of());
    }

    private static final class CapturingRegions implements RuntimeRegionRuntime {
        private List<RuntimeRegion> regions = new ArrayList<>();
        @Override public void replaceAll(List<RuntimeRegion> regions) { this.regions = List.copyOf(regions); }
        @Override public List<RuntimeRegion> snapshot() { return regions; }
    }

    private static final class CapturingNpcs implements NpcProvider {
        private boolean ready;
        private Deployment deployment;
        @Override public ApplyResult replace(Deployment deployment) { return new ApplyResult(0, 0, 0, List.of()); }
        @Override public boolean ownedDeploymentReady(String owner) {
            assertEquals("regions", owner);
            return ready;
        }
        @Override public Optional<Deployment> ownedDeployment(String owner) {
            assertEquals("regions", owner);
            return Optional.ofNullable(deployment);
        }
        @Override public String describe() { return "fake"; }
    }
}
