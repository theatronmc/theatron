package com.apeyron.theatron.module.regions;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PopulationInhabitantOwnerKeyTest {
    @Test
    void matchesThePortableV1GoldenVectors() throws Exception {
        try (var stream = getClass().getResourceAsStream("/population-inhabitant-runtime-key-v1.json")) {
            assertTrue(stream != null, "shared golden vectors must be on the test classpath");
            JsonArray vectors = JsonParser.parseReader(new InputStreamReader(stream, StandardCharsets.UTF_8))
                .getAsJsonArray();
            for (var element : vectors) {
                JsonObject vector = element.getAsJsonObject();
                assertEquals(vector.get("runtimeKey").getAsString(), PopulationInhabitantOwnerKey.derive(
                    vector.get("regionKey").getAsString(),
                    vector.get("moduleId").getAsString(),
                    vector.get("inhabitantIndex").getAsInt()));
            }
        }
    }

    @Test
    void outputIsBoundedAndChangesWithEveryOwnerDimension() {
        String base = PopulationInhabitantOwnerKey.derive("region:piazza", "population-main", 0);
        assertTrue(base.matches("theatron:pop:v1:[a-f0-9]{40}"));
        assertTrue(base.length() <= 64);
        assertTrue(!base.equals(PopulationInhabitantOwnerKey.derive("region:porto", "population-main", 0)));
        assertTrue(!base.equals(PopulationInhabitantOwnerKey.derive("region:piazza", "population-east", 0)));
        assertTrue(!base.equals(PopulationInhabitantOwnerKey.derive("region:piazza", "population-main", 1)));
    }
}
