package com.apeyron.theatron.module.regions;


import com.google.gson.JsonObject;
import com.apeyron.theatron.api.region.RuntimeRegion;
import com.apeyron.theatron.api.region.RegionPolicy;

import java.util.List;

/**
 * One region as deployed to this server — its polygon, typed policy, and the modules
 * attached to it. Built from the protected runtime resources and held by {@link RegionRuntime}.
 *
 * <p>The ordered vertices are the authoritative X/Z geometry. Derived bounds are retained only
 * for fast rejection. Null Y bounds mean full height.
 */
public final class DeployedRegion {

    /** One attached behaviour: its type and its raw config, read per-executor. */
    public record Module(String id, String type, JsonObject config) {}

    public final String resourceKey;
    public final String key;
    public final String world;
    public final List<RuntimeRegion.Vertex> vertices;
    public final int minX, minZ, maxX, maxZ;
    public final Integer yMin, yMax;
    public final String parentKey;
    public final int priority;
    public final List<Module> modules;
    public final RegionPolicy policy;

    public DeployedRegion(
        String resourceKey, String key, String world,
        List<RuntimeRegion.Vertex> vertices,
        Integer yMin, Integer yMax,
        String parentKey,
        int priority,
        List<Module> modules,
        RegionPolicy policy
    ) {
        this.resourceKey = resourceKey;
        this.key = key;
        this.world = world;
        this.vertices = List.copyOf(vertices);
        this.minX = vertices.stream().mapToInt(RuntimeRegion.Vertex::x).min().orElse(0);
        this.minZ = vertices.stream().mapToInt(RuntimeRegion.Vertex::z).min().orElse(0);
        this.maxX = vertices.stream().mapToInt(RuntimeRegion.Vertex::x).max().orElse(0);
        this.maxZ = vertices.stream().mapToInt(RuntimeRegion.Vertex::z).max().orElse(0);
        this.yMin = yMin;
        this.yMax = yMax;
        this.parentKey = parentKey;
        this.priority = priority;
        this.modules = modules;
        this.policy = policy == null ? RegionPolicy.neutral() : policy;
    }

    /** The first module of a type, or null — most modules are singletons on a region. */
    public Module module(String type) {
        for (Module m : modules) if (m.type().equals(type)) return m;
        return null;
    }
}
