package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionReadContract;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Projection of validated candidate resources; never reads live provider state. */
final class RegionReferenceIdentities {
    static final String KIND = RegionReadContract.REGION_KIND;
    private RegionReferenceIdentities() {}

    static Map<RuntimeResourceReference, String> resolve(List<RuntimeResourceView> resources,
        Set<RuntimeResourceReference> requested) throws Exception {
        Map<RuntimeResourceReference, String> result = new LinkedHashMap<>();
        for (RuntimeResourceView resource : resources) {
            if (requested.stream().noneMatch(reference -> KIND.equals(reference.kind()) && resource.key().equals(reference.key()))) continue;
            RuntimeResourceReference reference = new RuntimeResourceReference(KIND, resource.key());
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(CanonicalJson.serialize(projection(resource)).getBytes(StandardCharsets.UTF_8)));
            if (result.putIfAbsent(reference, hash) != null)
                throw new IllegalArgumentException("Duplicate Region resource identity");
        }
        return Map.copyOf(result);
    }

    static JsonObject projection(RuntimeResourceView resource) throws Exception {
        if (!"region".equals(resource.kind()) || resource.schemaVersion() != 2)
            throw new IllegalArgumentException("Region spatial references require schema-2 Region resources");
        JsonObject body = resource.body();
        if (!body.has("world") || !body.get("world").isJsonPrimitive() || !body.get("world").getAsJsonPrimitive().isString()
            || body.get("world").getAsString().isBlank() || body.get("world").getAsString().length() > 120)
            throw new IllegalArgumentException("Region spatial reference requires its authored world");
        if (!body.has("shape") || !body.get("shape").isJsonObject())
            throw new IllegalArgumentException("Region spatial reference requires polygon geometry");
        RegionGeometry.requireFullHeight(body.getAsJsonObject("shape"), resource.key());
        var points = RegionGeometry.vertices(body.getAsJsonObject("shape"), resource.key());
        JsonObject source = new JsonObject();
        source.addProperty("key", resource.key());
        source.addProperty("schemaVersion", resource.schemaVersion());
        source.addProperty("world", body.get("world").getAsString());
        JsonObject shape = new JsonObject();
        JsonArray vertices = new JsonArray();
        for (var value : points) {
            JsonObject vertex = new JsonObject();
            vertex.addProperty("x", value.x());
            vertex.addProperty("z", value.z());
            vertices.add(vertex);
        }
        shape.add("vertices", vertices);
        shape.add("yMin", JsonNull.INSTANCE);
        shape.add("yMax", JsonNull.INSTANCE);
        source.add("shape", shape);
        return source;
    }
}
