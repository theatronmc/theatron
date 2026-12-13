package com.apeyron.theatron.plugin.provider;

import com.apeyron.theatron.api.provider.ProviderProbeResult;

import java.util.List;
import java.util.Objects;
import java.nio.file.Path;

/** Main-thread snapshot of one canonical Paper plugin instance and its adapter probe. */
public record ProviderRuntimeCandidate(
    String instanceId,
    String name,
    List<String> aliases,
    String version,
    boolean enabled,
    ClassLoader classLoader,
    ProviderProbeResult probe,
    Path sourceJar
) {
    public ProviderRuntimeCandidate(
        String instanceId,
        String name,
        List<String> aliases,
        String version,
        boolean enabled,
        ClassLoader classLoader,
        ProviderProbeResult probe
    ) {
        this(instanceId, name, aliases, version, enabled, classLoader, probe, null);
    }

    public ProviderRuntimeCandidate {
        if (instanceId == null || instanceId.isBlank()) throw new IllegalArgumentException("instance id is required");
        if (name == null || name.isBlank()) throw new IllegalArgumentException("plugin name is required");
        aliases = aliases == null ? List.of() : List.copyOf(aliases);
        version = version == null || version.isBlank() ? "unknown" : version;
        Objects.requireNonNull(classLoader, "classLoader");
        Objects.requireNonNull(probe, "probe");
        sourceJar = sourceJar == null ? null : sourceJar.toAbsolutePath().normalize();
    }
}
