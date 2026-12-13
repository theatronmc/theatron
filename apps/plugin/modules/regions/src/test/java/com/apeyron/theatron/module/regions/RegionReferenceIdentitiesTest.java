package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import static org.junit.jupiter.api.Assertions.*;

class RegionReferenceIdentitiesTest {
    private static RuntimeResourceView resource(JsonObject row) {
        return new RuntimeResourceView(row.get("key").getAsString(), row.get("kind").getAsString(),
            row.get("schemaVersion").getAsInt(), row.getAsJsonObject("body"), List.of(), List.of());
    }

    @Test void spatialProjectionAgreesWithIndependentPortableVectors() throws Exception {
        var vectors = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"),
            "region-reference-identities-v1.json"))).getAsJsonArray();
        Map<String, String> hashes = new HashMap<>();
        for (var item : vectors) {
            JsonObject vector = item.getAsJsonObject();
            RuntimeResourceView resource = resource(vector.getAsJsonObject("resource"));
            String before = CanonicalJson.serialize(resource.body());
            var ref = new RuntimeResourceReference(RegionReferenceIdentities.KIND, resource.key());
            String hash = vector.get("sha256").getAsString();
            assertEquals(vector.get("canonical").getAsString(), CanonicalJson.serialize(RegionReferenceIdentities.projection(resource)));
            assertEquals(Map.of(ref, hash), RegionReferenceIdentities.resolve(List.of(resource), Set.of(ref)));
            assertEquals(Map.of(), RegionReferenceIdentities.resolve(List.of(resource), Set.of(
                new RuntimeResourceReference(RegionReferenceIdentities.KIND, "missing:region"),
                new RuntimeResourceReference("theatron:variable", resource.key()))));
            assertThrows(IllegalArgumentException.class, () -> RegionReferenceIdentities.resolve(List.of(resource, resource), Set.of(ref)));
            assertEquals(before, CanonicalJson.serialize(resource.body()));
            hashes.put(vector.get("name").getAsString(), hash);
        }
        assertEquals(hashes.get("direct"), hashes.get("renamed"));
        assertEquals(hashes.get("direct"), hashes.get("policy"));
        for (String changed : List.of("scenario", "world", "geometry")) assertNotEquals(hashes.get("direct"), hashes.get(changed));
    }

    @Test void refusesInvalidSpatialSourcesAndNeverTreatsBodyAliasesAsResourceIdentity() throws Exception {
        JsonObject row = JsonParser.parseString(Files.readString(Path.of(System.getProperty("theatron.extensionFixtures"),
            "region-reference-identities-v1.json"))).getAsJsonArray().get(0).getAsJsonObject().getAsJsonObject("resource");
        row.getAsJsonObject("body").addProperty("regionKey", "alias:one");
        row.getAsJsonObject("body").addProperty("key", "alias:two");
        var reference = new RuntimeResourceReference(RegionReferenceIdentities.KIND, row.get("key").getAsString());
        assertEquals(Map.of(), RegionReferenceIdentities.resolve(List.of(resource(row)), Set.of(
            new RuntimeResourceReference(RegionReferenceIdentities.KIND, "alias:one"),
            new RuntimeResourceReference(RegionReferenceIdentities.KIND, "alias:two"))));
        for (String malformed : List.of("world", "shape", "bounds", "coordinate", "schema", "kind")) {
            JsonObject bad = row.deepCopy();
            switch (malformed) {
                case "world" -> bad.getAsJsonObject("body").remove("world");
                case "shape" -> bad.getAsJsonObject("body").remove("shape");
                case "bounds" -> bad.getAsJsonObject("body").getAsJsonObject("shape").addProperty("yMin", 0);
                case "coordinate" -> bad.getAsJsonObject("body").getAsJsonObject("shape").getAsJsonArray("vertices")
                    .get(0).getAsJsonObject().addProperty("x", "0");
                case "schema" -> bad.addProperty("schemaVersion", 1);
                case "kind" -> bad.addProperty("kind", "variable");
            }
            Class<? extends Exception> expected = Set.of("bounds", "coordinate").contains(malformed)
                ? InvalidRuntimeResourceException.class : IllegalArgumentException.class;
            assertThrows(expected, () -> RegionReferenceIdentities.resolve(List.of(resource(bad)), Set.of(reference)), malformed);
        }
    }
}
