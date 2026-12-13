package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.npc.NpcProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.bukkit.World;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Map;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class RegionPopulationScaleTest {
    @Test
    void disabledPopulationPatrolDoesNotReachTheGeneratedNpc() {
        JsonObject config = JsonParser.parseString("""
            {"inhabitants":[{"index":0,"movement":"patrol","patrol":{
              "enabled":false,"pauseSeconds":4,
              "points":[{"x":1,"y":64,"z":1},{"x":4,"y":64,"z":4}]
            }}]}
            """).getAsJsonObject();
        CapturingProvider provider = new CapturingProvider();
        RegionPopulator populator = new RegionPopulator(Logger.getAnonymousLogger(), () -> provider);

        populator.populate("region:piazza", world(), square(), new RegionPopulator.Spec(
            "population-main", 1, "Citizen", "calm", "roam", "normal",
            NpcSpec.Goal.NONE, RegionRuntime.parseInhabitants(config)));

        Map<String, NpcProvider.PropertyValue> properties = provider.deployment.definitions().getFirst().properties();
        assertFalse(properties.containsKey("theatron:npc.navigation.waypoints"));
    }

    @Test
    void populationPatrolDisablesWanderAndUsesTheProviderNeutralWaypointProperty() {
        JsonObject config = JsonParser.parseString("""
            {"inhabitants":[{"index":0,"movement":"patrol","patrol":{
              "enabled":true,"pauseSeconds":4,
              "points":[{"x":1,"y":64,"z":1},{"x":4,"y":null,"z":4}]
            }}]}
            """).getAsJsonObject();
        CapturingProvider provider = new CapturingProvider();
        RegionPopulator populator = new RegionPopulator(Logger.getAnonymousLogger(), () -> provider);

        populator.populate("region:piazza", world(), square(), new RegionPopulator.Spec(
            "population-main", 1, "Citizen", "calm", "roam", "normal",
            NpcSpec.Goal.NONE, RegionRuntime.parseInhabitants(config)));

        Map<String, NpcProvider.PropertyValue> properties = provider.deployment.definitions().getFirst().properties();
        assertFalse(properties.get("theatron:npc.navigation.wander").value().getAsJsonObject().get("enabled").getAsBoolean());
        assertEquals(JsonParser.parseString("""
            [{"x":1.0,"y":64.0,"z":1.0,"pauseSeconds":4},{"x":4.0,"y":null,"z":4.0,"pauseSeconds":4}]
            """), properties.get("theatron:npc.navigation.waypoints").value());
    }

    @Test
    void populationModuleIdentityReachesDistinctGeneratedNpcKeysAndReplayStaysIdempotent() {
        CapturingProvider provider = new CapturingProvider();
        RegionPopulator populator = new RegionPopulator(Logger.getAnonymousLogger(), () -> provider);
        RegionPopulator.Spec west = new RegionPopulator.Spec(
            "population-west", 1, "Citizen", "calm", "idle", "normal",
            NpcSpec.Goal.NONE, List.of());
        RegionPopulator.Spec east = new RegionPopulator.Spec(
            "population-east", 1, "Citizen", "calm", "idle", "normal",
            NpcSpec.Goal.NONE, List.of());

        populator.populate("region:piazza", world(), square(), west);
        populator.populate("region:piazza", world(), square(), east);
        populator.populate("region:piazza", world(), square(), west);

        assertEquals(java.util.stream.Stream.of(
            PopulationInhabitantOwnerKey.derive("region:piazza", "population-east", 0),
            PopulationInhabitantOwnerKey.derive("region:piazza", "population-west", 0)
        ).sorted().toList(), provider.deployment.definitions().stream().map(NpcProvider.Definition::id).sorted().toList());
        assertEquals(2, provider.deployment.placements().size());
    }

    @Test
    void populationPropertiesReachTheGeneratedNpcDefinitionAndAbsentPropertiesStayAbsent() {
        JsonObject config = JsonParser.parseString("""
            {
              "inhabitants": [
                {"index": 0, "properties": {
                  "theatron:npc.appearance.scale": {"type": "object", "value": {"scale": 2}},
                  "theatron:npc.navigation.speed": {"type": "decimal", "value": 0.5}
                }},
                {"index": 1}
              ]
            }
            """).getAsJsonObject();

        CapturingProvider provider = new CapturingProvider();
        RegionPopulator populator = new RegionPopulator(Logger.getAnonymousLogger(), () -> provider);
        populator.populate("region:piazza", world(), square(), new RegionPopulator.Spec(
            "population-main", 2, "Citizen", "calm", "idle", "normal", NpcSpec.Goal.NONE,
            RegionRuntime.parseInhabitants(config)));

        Map<String, NpcProvider.PropertyValue> scaled = provider.deployment.definitions().get(0).properties();
        Map<String, NpcProvider.PropertyValue> absent = provider.deployment.definitions().get(1).properties();
        assertEquals(0.5, scaled.get("theatron:npc.navigation.speed").value().getAsDouble());
        assertEquals(2, scaled.get("theatron:npc.appearance.scale").value().getAsJsonObject().get("scale").getAsInt());
        assertFalse(absent.containsKey("theatron:npc.appearance.scale"));
    }

    @Test
    void authoredNonPlayerEntityTypeAndScaleReachTheProviderTogether() {
        JsonObject config = JsonParser.parseString("""
            {"inhabitants":[{"index":0,"properties":{
              "theatron:npc.identity.entity-type":{"type":"namespaced-key","value":"minecraft:villager"},
              "theatron:npc.appearance.scale":{"type":"object","value":{"scale":2}}
            }}]}
            """).getAsJsonObject();

        CapturingProvider provider = new CapturingProvider();
        RegionPopulator populator = new RegionPopulator(Logger.getAnonymousLogger(), () -> provider);
        populator.populate("region:piazza", world(), square(), new RegionPopulator.Spec(
            "population-main", 1, "Citizen", "calm", "idle", "normal", NpcSpec.Goal.NONE,
            RegionRuntime.parseInhabitants(config)));

        NpcProvider.Definition definition = provider.deployment.definitions().getFirst();
        assertEquals("minecraft:villager", definition.entityType());
        assertEquals(2, definition.properties().get("theatron:npc.appearance.scale")
            .value().getAsJsonObject().get("scale").getAsInt());
    }

    @Test
    void absentOrInvalidTypedEntityTypeDefaultsToPlayer() {
        for (String properties : List.of(
            "{}",
            "{\"theatron:npc.identity.entity-type\":{\"type\":\"text\",\"value\":\"minecraft:villager\"}}",
            "{\"theatron:npc.identity.entity-type\":{\"type\":\"namespaced-key\",\"value\":\"not a key\"}}")) {
            JsonObject config = JsonParser.parseString("{\"inhabitants\":[{\"index\":0,\"properties\":" + properties + "}]}")
                .getAsJsonObject();
            CapturingProvider provider = new CapturingProvider();
            RegionPopulator populator = new RegionPopulator(Logger.getAnonymousLogger(), () -> provider);
            populator.populate("region:piazza", world(), square(), new RegionPopulator.Spec(
                "population-main", 1, "Citizen", "calm", "idle", "normal", NpcSpec.Goal.NONE,
                RegionRuntime.parseInhabitants(config)));
            assertEquals("minecraft:player", provider.deployment.definitions().getFirst().entityType());
        }
    }

    private static World world() {
        return (World) Proxy.newProxyInstance(World.class.getClassLoader(), new Class<?>[] { World.class }, (proxy, method, args) -> {
            if (method.getName().equals("getHighestBlockYAt")) return 64;
            if (method.getName().equals("getName")) return "world";
            if (method.getReturnType().equals(boolean.class)) return false;
            if (method.getReturnType().equals(int.class)) return 0;
            if (method.getReturnType().equals(long.class)) return 0L;
            if (method.getReturnType().equals(float.class)) return 0F;
            if (method.getReturnType().equals(double.class)) return 0D;
            return null;
        });
    }

    private static List<RuntimeRegion.Vertex> square() {
        return List.of(new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(5, 0),
            new RuntimeRegion.Vertex(5, 5), new RuntimeRegion.Vertex(0, 5));
    }

    private static final class CapturingProvider implements NpcProvider {
        private Deployment deployment;

        @Override
        public ApplyResult replace(Deployment deployment) {
            this.deployment = deployment;
            return new ApplyResult(deployment.definitions().size(), 0, 0, List.of());
        }

        @Override
        public String describe() {
            return "test";
        }
    }
}
