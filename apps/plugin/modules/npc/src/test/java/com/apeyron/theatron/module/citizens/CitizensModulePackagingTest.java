package com.apeyron.theatron.module.citizens;

import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

import java.io.InputStreamReader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class CitizensModulePackagingTest {
    @Test
    void citizensIsASoftLifecycleEdgeAndProviderCapability() {
        var resource = CitizensModulePackagingTest.class.getClassLoader()
            .getResourceAsStream("theatron-module.yml");
        var descriptor = YamlConfiguration.loadConfiguration(new InputStreamReader(resource));

        assertEquals("npc", descriptor.getString("id"));
        assertEquals(java.util.List.of("Citizens"), descriptor.getStringList("soft-depends-plugins"));
        assertEquals(java.util.List.of(), descriptor.getStringList("requires-plugins"));
        assertEquals("citizens.api.v2",
            descriptor.getMapList("requires-providers").getFirst().get("capability"));
        assertEquals(java.util.List.of("Citizens"),
            descriptor.getMapList("requires-providers").getFirst().get("candidates"));
        assertEquals("Citizens",
            descriptor.getMapList("requires-providers").getFirst().get("recommended"));
        assertFalse(CitizensModule.class.getProtectionDomain().getCodeSource().getLocation()
            .toString().contains("citizens-main"));
    }
}
