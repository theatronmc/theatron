package com.apeyron.theatron.api.region;

import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.List;

/** Canonical Region value. resourceKey identifies the publication resource; key is the
 * server-global authored identity used by gameplay and the native provider. */
public record RuntimeRegion(
    String resourceKey,
    String key,
    String world,
    List<Vertex> vertices,
    Integer yMin,
    Integer yMax,
    String parentKey,
    int priority,
    List<RuntimeRegionModule> modules,
    RegionPolicy policy
) {
    public RuntimeRegion {
        new com.apeyron.theatron.api.runtime.RuntimeResourceReference(RegionReadContract.REGION_KIND, resourceKey);
        if (key == null || key.isBlank()) throw new IllegalArgumentException("region key is required");
        if (world == null || world.isBlank()) throw new IllegalArgumentException("region world is required");
        vertices = canonicalVertices(vertices);
        if (vertices.size() < 3 || vertices.size() > 64) {
            throw new IllegalArgumentException("a region polygon requires between 3 and 64 vertices");
        }
        if ((yMin == null) != (yMax == null)) {
            throw new IllegalArgumentException("vertical bounds must be both present or both absent");
        }
        if (yMin != null && yMin > yMax) throw new IllegalArgumentException("minimum Y must not exceed maximum Y");
        parentKey = parentKey == null || parentKey.isBlank() ? null : parentKey;
        modules = List.copyOf(modules == null ? List.of() : modules);
        policy = policy == null ? RegionPolicy.neutral() : policy;
    }

    private static List<Vertex> canonicalVertices(List<Vertex> input) {
        List<Vertex> result = new ArrayList<>(input == null ? List.of() : input);
        if (result.size() > 1 && result.get(0).equals(result.get(result.size() - 1))) {
            result.remove(result.size() - 1);
        }
        return List.copyOf(result);
    }

    public record Vertex(int x, int z) {}

    public record RuntimeRegionModule(String id, String type, JsonObject config) {
        public RuntimeRegionModule {
            if (id == null || id.isBlank()) throw new IllegalArgumentException("region module id is required");
            if (type == null || type.isBlank()) throw new IllegalArgumentException("region module type is required");
            config = config == null ? new JsonObject() : config.deepCopy();
        }

        @Override public JsonObject config() { return config.deepCopy(); }
    }
}
