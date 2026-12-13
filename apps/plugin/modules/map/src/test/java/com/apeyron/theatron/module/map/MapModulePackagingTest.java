package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

import java.io.InputStreamReader;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

final class MapModulePackagingTest {
    @Test
    void dynmapIsAProviderCapabilityWhileTheLegacySoftEdgeRemains() {
        var resource = MapModulePackagingTest.class.getClassLoader()
            .getResourceAsStream("theatron-module.yml");
        var descriptor = YamlConfiguration.loadConfiguration(new InputStreamReader(resource));

        assertEquals("map", descriptor.getString("id"));
        assertEquals(java.util.List.of("dynmap"), descriptor.getStringList("soft-depends-plugins"));
        assertEquals(java.util.List.of(), descriptor.getStringList("requires-plugins"));
        assertEquals("dynmap.api.v3",
            descriptor.getMapList("requires-providers").getFirst().get("capability"));
        assertEquals(java.util.List.of("dynmap"),
            descriptor.getMapList("requires-providers").getFirst().get("candidates"));
        assertEquals("dynmap",
            descriptor.getMapList("requires-providers").getFirst().get("recommended"));
        assertFalse(MapModule.class.getProtectionDomain().getCodeSource().getLocation()
            .toString().contains("DynmapCoreAPI"));
    }
}
