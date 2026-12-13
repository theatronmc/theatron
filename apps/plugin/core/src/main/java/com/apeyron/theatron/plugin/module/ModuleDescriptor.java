package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.provider.ProviderRequirement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.bukkit.configuration.file.YamlConfiguration;

/** Validated metadata read from a module jar's {@code theatron-module.yml}. */
record ModuleDescriptor(
    String id,
    String name,
    String version,
    String mainClass,
    int api,
    List<String> requiredModules,
    List<String> softModuleDependencies,
    List<String> requiredPlugins,
    List<String> softPluginDependencies,
    List<ProviderRequirement> providerRequirements,
    List<String> provides,
    String target,
    List<String> minecraftVersions,
    boolean hotUnload
) {
    ModuleDescriptor(
        String id,
        String name,
        String version,
        String mainClass,
        int api,
        List<String> requiredModules,
        List<String> softModuleDependencies,
        List<String> requiredPlugins,
        List<String> softPluginDependencies,
        List<String> provides,
        String target,
        List<String> minecraftVersions,
        boolean hotUnload
    ) {
        this(id, name, version, mainClass, api, requiredModules, softModuleDependencies,
            requiredPlugins, softPluginDependencies, List.of(), provides, target, minecraftVersions,
            hotUnload);
    }

    static ModuleDescriptor parse(YamlConfiguration yaml) {
        String id = required(yaml, "id");
        if (!id.matches("[a-z0-9][a-z0-9-]*")) {
            throw new IllegalArgumentException("Invalid module id: " + id);
        }
        int api = yaml.getInt("api", -1);
        if (api != 1) throw new IllegalArgumentException("Unsupported module API " + api);
        List<String> minecraftVersions = List.copyOf(yaml.getStringList("minecraft-versions"));
        if (minecraftVersions.isEmpty() || minecraftVersions.stream().anyMatch(String::isBlank)) {
            throw new IllegalArgumentException("Missing descriptor field: minecraft-versions");
        }
        return new ModuleDescriptor(
            id,
            yaml.getString("name", id),
            required(yaml, "version"),
            required(yaml, "main"),
            api,
            List.copyOf(yaml.getStringList("requires-modules")),
            List.copyOf(yaml.getStringList("soft-depends-modules")),
            List.copyOf(yaml.getStringList("requires-plugins")),
            List.copyOf(yaml.getStringList("soft-depends-plugins")),
            providerRequirements(yaml),
            List.copyOf(yaml.getStringList("provides")),
            required(yaml, "target"),
            minecraftVersions,
            yaml.getBoolean("hot-unload", false)
        );
    }

    private static List<ProviderRequirement> providerRequirements(YamlConfiguration yaml) {
        List<ProviderRequirement> requirements = new ArrayList<>();
        for (Map<?, ?> entry : yaml.getMapList("requires-providers")) {
            Object capability = entry.get("capability");
            Object candidates = entry.get("candidates");
            Object recommended = entry.get("recommended");
            if (!(capability instanceof String capabilityId)
                || !(recommended instanceof String recommendedIdentity)
                || !(candidates instanceof List<?> candidateValues)
                || candidateValues.stream().anyMatch(value -> !(value instanceof String))) {
                throw new IllegalArgumentException("Malformed requires-providers entry");
            }
            requirements.add(new ProviderRequirement(
                capabilityId,
                candidateValues.stream().map(String.class::cast).toList(),
                recommendedIdentity));
        }
        requirements.sort(java.util.Comparator.comparing(ProviderRequirement::capability));
        return List.copyOf(requirements);
    }

    boolean supportsMinecraft(String minecraftVersion) {
        return minecraftVersions.contains(minecraftVersion);
    }

    private static String required(YamlConfiguration yaml, String key) {
        String value = Objects.requireNonNullElse(yaml.getString(key), "").trim();
        if (value.isEmpty()) throw new IllegalArgumentException("Missing descriptor field: " + key);
        return value;
    }
}
