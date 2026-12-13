package com.apeyron.theatron.module.hud;

import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

import java.io.InputStreamReader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class HudModuleProviderPackagingTest {
    @Test
    void packetEventsUsesTheSameCapabilityContractAsConversationAndIsNotBundled() {
        var resource = HudModuleProviderPackagingTest.class.getClassLoader()
            .getResourceAsStream("theatron-module.yml");
        var descriptor = YamlConfiguration.loadConfiguration(new InputStreamReader(resource));

        assertEquals(java.util.List.of(), descriptor.getStringList("requires-plugins"));
        assertEquals(java.util.List.of("packetevents"), descriptor.getStringList("soft-depends-plugins"));
        assertEquals("packetevents.api.v2",
            descriptor.getMapList("requires-providers").getFirst().get("capability"));
        assertEquals(java.util.List.of("packetevents"),
            descriptor.getMapList("requires-providers").getFirst().get("candidates"));
        assertEquals("packetevents",
            descriptor.getMapList("requires-providers").getFirst().get("recommended"));
        assertFalse(HudModule.class.getProtectionDomain().getCodeSource().getLocation()
            .toString().contains("PacketEvents"));
    }
}
