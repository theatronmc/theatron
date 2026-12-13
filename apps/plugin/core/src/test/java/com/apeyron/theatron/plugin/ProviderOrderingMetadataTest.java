package com.apeyron.theatron.plugin;

import static org.junit.jupiter.api.Assertions.*;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

final class ProviderOrderingMetadataTest {
    @Test
    void ordersTheatronAfterOptionalCitizensWithoutJoiningItsClasspath() {
        var resource = getClass().getClassLoader().getResourceAsStream("paper-plugin.yml");
        assertNotNull(resource, "processed paper-plugin.yml");
        var descriptor = YamlConfiguration.loadConfiguration(
            new InputStreamReader(resource, StandardCharsets.UTF_8));

        String dependency = "dependencies.server.Citizens.";
        assertEquals("BEFORE", descriptor.getString(dependency + "load"));
        assertFalse(descriptor.getBoolean(dependency + "required", true));
        assertFalse(descriptor.getBoolean(dependency + "join-classpath", true));
    }

    @Test
    void ordersTheatronAfterOptionalLuckPermsWithoutJoiningItsClasspath() {
        var resource = getClass().getClassLoader().getResourceAsStream("paper-plugin.yml");
        assertNotNull(resource, "processed paper-plugin.yml");
        var descriptor = YamlConfiguration.loadConfiguration(
            new InputStreamReader(resource, StandardCharsets.UTF_8));

        String dependency = "dependencies.server.LuckPerms.";
        assertEquals("BEFORE", descriptor.getString(dependency + "load"));
        assertFalse(descriptor.getBoolean(dependency + "required", true));
        assertFalse(descriptor.getBoolean(dependency + "join-classpath", true));
    }

    @Test
    void ordersTheatronAfterEveryOptionalRegionsProviderWithoutJoiningItsClasspath() {
        var resource = getClass().getClassLoader().getResourceAsStream("paper-plugin.yml");
        assertNotNull(resource, "processed paper-plugin.yml");
        var descriptor = YamlConfiguration.loadConfiguration(
            new InputStreamReader(resource, StandardCharsets.UTF_8));

        for (String provider : java.util.List.of("WorldEdit", "FastAsyncWorldEdit", "WorldGuard")) {
            String dependency = "dependencies.server." + provider + ".";
            assertEquals("BEFORE", descriptor.getString(dependency + "load"), provider);
            assertFalse(descriptor.getBoolean(dependency + "required", true), provider);
            assertFalse(descriptor.getBoolean(dependency + "join-classpath", true), provider);
        }
    }
}
