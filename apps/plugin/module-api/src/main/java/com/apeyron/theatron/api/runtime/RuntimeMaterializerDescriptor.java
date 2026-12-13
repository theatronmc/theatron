package com.apeyron.theatron.api.runtime;

import java.util.List;

/** One atomic materializer may own multiple schema versions of the same semantic resource. */
public final class RuntimeMaterializerDescriptor {
    private final String id;
    private final List<RuntimeResourceKind> resources;
    private final List<String> requiredCapabilities;

    public RuntimeMaterializerDescriptor(String id, RuntimeResourceKind resource, List<String> requiredCapabilities) {
        this(id, List.of(resource), requiredCapabilities);
    }

    public RuntimeMaterializerDescriptor(String id, List<RuntimeResourceKind> resources, List<String> requiredCapabilities) {
        if (id == null || id.isBlank()) throw new IllegalArgumentException("runtime materializer id is required");
        this.id = id;
        this.resources = List.copyOf(resources == null ? List.of() : resources);
        if (this.resources.isEmpty()) throw new IllegalArgumentException("runtime materializer resources are required");
        if (this.resources.stream().distinct().count() != this.resources.size()) {
            throw new IllegalArgumentException("runtime materializer resources must be distinct");
        }
        this.requiredCapabilities = List.copyOf(requiredCapabilities == null ? List.of() : requiredCapabilities);
    }

    public String id() { return id; }
    public RuntimeResourceKind resource() { return resources.get(0); }
    public List<RuntimeResourceKind> resources() { return resources; }
    public List<String> requiredCapabilities() { return requiredCapabilities; }
}
