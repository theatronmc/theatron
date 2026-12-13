package com.apeyron.theatron.module.canary;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/** Exact-target probe for Region-owned Population generation and patrol projection. */
final class PopulationReleaseProbe {
    static final String REGION_KEY = "release-probe:population";
    private static final String NPC_OWNER = "regions";

    private PopulationReleaseProbe() {}

    static void run(RuntimeRegionRuntime regions) {
        regions.replaceAll(List.of(new RuntimeRegion(
            "direct:placement/" + REGION_KEY, REGION_KEY,
            "world",
            List.of(
                new RuntimeRegion.Vertex(16, 0),
                new RuntimeRegion.Vertex(24, 0),
                new RuntimeRegion.Vertex(24, 8),
                new RuntimeRegion.Vertex(16, 8)),
            null,
            null,
            null,
            12,
            List.of(
                new RuntimeRegion.RuntimeRegionModule("release-probe:population-west", "population", population("Mercante", 18, 20)),
                new RuntimeRegion.RuntimeRegionModule("release-probe:population-east", "population", population("Artigiano", 22, 23))
            ), com.apeyron.theatron.api.region.RegionPolicy.neutral())));
    }

    record Observation(int modules, int inhabitants, int patrols) {}

    static Optional<Observation> observe(RuntimeRegionRuntime regions, NpcProvider provider) {
        if (!provider.ownedDeploymentReady(NPC_OWNER)) return Optional.empty();
        RuntimeRegion region = regions.snapshot().stream()
            .filter(candidate -> REGION_KEY.equals(candidate.key()))
            .findFirst().orElse(null);
        if (region == null) return Optional.empty();
        int modules = (int) region.modules().stream().filter(module -> "population".equals(module.type())).count();
        NpcProvider.Deployment deployment = provider.ownedDeployment(NPC_OWNER).orElse(null);
        if (deployment == null || deployment.definitions().size() != deployment.placements().size()) {
            return Optional.empty();
        }
        Map<String, NpcProvider.Definition> definitions = deployment.definitions().stream()
            .collect(Collectors.toMap(NpcProvider.Definition::id, Function.identity()));
        int inhabitants = deployment.placements().size();
        int patrols = (int) deployment.placements().stream().filter(placement -> {
            NpcProvider.Definition definition = definitions.get(placement.definitionKey());
            if (definition == null) return false;
            NpcProvider.PropertyValue waypoints = placement.overrides().getOrDefault(
                "theatron:npc.navigation.waypoints",
                definition.properties().get("theatron:npc.navigation.waypoints"));
            return waypoints != null && "list".equals(waypoints.type()) && waypoints.value().isJsonArray()
                && waypoints.value().getAsJsonArray().size() >= 2;
        }).count();
        if (modules != 2 || inhabitants != 2 || patrols != 2) return Optional.empty();
        return Optional.of(new Observation(modules, inhabitants, patrols));
    }

    private static JsonObject population(String name, int firstX, int secondX) {
        JsonObject config = new JsonObject();
        config.addProperty("count", 1);
        config.addProperty("role", "citizen");
        config.addProperty("activity", "always");
        config.addProperty("movement", "idle");
        JsonObject profile = new JsonObject();
        profile.addProperty("index", 0);
        profile.addProperty("name", name);
        profile.addProperty("movement", "patrol");
        JsonObject patrol = new JsonObject();
        patrol.addProperty("enabled", true);
        patrol.addProperty("pauseSeconds", 1);
        JsonArray points = new JsonArray();
        points.add(point(firstX, 2));
        points.add(point(secondX, 6));
        patrol.add("points", points);
        profile.add("patrol", patrol);
        JsonArray inhabitants = new JsonArray();
        inhabitants.add(profile);
        config.add("inhabitants", inhabitants);
        return config;
    }

    private static JsonObject point(int x, int z) {
        JsonObject point = new JsonObject();
        point.addProperty("x", x);
        point.addProperty("y", 80);
        point.addProperty("z", z);
        return point;
    }
}
