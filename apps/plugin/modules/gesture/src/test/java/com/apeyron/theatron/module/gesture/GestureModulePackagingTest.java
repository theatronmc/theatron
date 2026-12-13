package com.apeyron.theatron.module.gesture;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;

final class GestureModulePackagingTest {
    @Test
    void processedDescriptorDeclaresTheCompleteGestureRuntimeContract() {
        var resource = GestureModulePackagingTest.class.getClassLoader()
            .getResourceAsStream("theatron-module.yml");
        assertNotNull(resource, "processed module descriptor");
        var descriptor = YamlConfiguration.loadConfiguration(
            new InputStreamReader(resource, StandardCharsets.UTF_8));

        assertEquals("gesture", descriptor.getString("id"));
        assertEquals("com.apeyron.theatron.module.gesture.GestureModule", descriptor.getString("main"));
        assertEquals(1, descriptor.getInt("api"));
        assertEquals(List.of("npc", "content"), descriptor.getStringList("requires-modules"));
        assertEquals(List.of(), descriptor.getStringList("soft-depends-modules"));
        assertEquals(List.of("packetevents"), descriptor.getStringList("requires-plugins"));
        assertEquals(List.of("gesture"), descriptor.getStringList("provides"));
        assertEquals(List.of(System.getProperty("theatron.minecraft-version")),
            descriptor.getStringList("minecraft-versions"));
        assertEquals(System.getProperty("theatron.target"), descriptor.getString("target"));
        assertFalse(descriptor.getBoolean("hot-unload", true));
    }
}
