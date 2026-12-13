package com.apeyron.theatron.module.regions;

import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

final class RegionsModulePackagingTest {
    @Test
    void worldGuardAndWorldEditAreSeparateProviderCapabilitiesWithFaweAsRecommendation() {
        var resource = getClass().getClassLoader().getResourceAsStream("theatron-module.yml");
        assertNotNull(resource, "processed regions descriptor");
        var descriptor = YamlConfiguration.loadConfiguration(
            new InputStreamReader(resource, StandardCharsets.UTF_8));

        assertEquals(List.of(java.util.Map.of("id", "theatron:region-events", "version", "1.0.0"), java.util.Map.of("id", "theatron:region-queries", "version", "1.0.0")), descriptor.getMapList("extension-contracts"));
        assertEquals(List.of(), descriptor.getStringList("requires-plugins"));
        assertEquals(List.of("FastAsyncWorldEdit", "WorldEdit", "WorldGuard"),
            descriptor.getStringList("soft-depends-plugins"));
        assertEquals(List.of(
            java.util.Map.of(
                "capability", "worldguard.api.v7",
                "candidates", List.of("WorldGuard"),
                "recommended", "WorldGuard"),
            java.util.Map.of(
                "capability", "worldedit.api.v7",
                "candidates", List.of("FastAsyncWorldEdit", "WorldEdit"),
                "recommended", "FastAsyncWorldEdit")
        ), descriptor.getMapList("requires-providers"));
    }
}
