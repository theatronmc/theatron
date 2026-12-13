package com.apeyron.theatron.module.permissions;

import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

import java.io.InputStreamReader;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

final class PermissionsModulePackagingTest {
    @Test
    void providerIsASoftLifecycleEdgeAndIsNotBundled() {
        var resource = PermissionsModulePackagingTest.class.getClassLoader()
            .getResourceAsStream("theatron-module.yml");
        var descriptor = YamlConfiguration.loadConfiguration(new InputStreamReader(resource));

        assertEquals("permissions", descriptor.getString("id"));
        assertEquals(java.util.List.of("LuckPerms"), descriptor.getStringList("soft-depends-plugins"));
        assertEquals(java.util.List.of(), descriptor.getStringList("requires-plugins"));
        assertEquals("luckperms.api.v5",
            descriptor.getMapList("requires-providers").getFirst().get("capability"));
        assertEquals(java.util.List.of("LuckPerms"),
            descriptor.getMapList("requires-providers").getFirst().get("candidates"));
        assertEquals("LuckPerms",
            descriptor.getMapList("requires-providers").getFirst().get("recommended"));
        assertFalse(PermissionsModule.class.getProtectionDomain().getCodeSource().getLocation()
            .toString().contains("LuckPerms"));
    }
}
