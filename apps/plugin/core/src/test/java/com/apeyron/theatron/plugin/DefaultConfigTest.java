package com.apeyron.theatron.plugin;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

final class DefaultConfigTest {
    @Test
    void shipsOnlyOperatorRelevantConfiguration() throws Exception {
        String source;
        try (InputStream stream = getClass().getResourceAsStream("/config.yml")) {
            assertNotNull(stream);
            source = new String(stream.readAllBytes(), StandardCharsets.UTF_8);
        }

        List<String> comments = source.lines()
            .filter(line -> line.startsWith("#"))
            .toList();
        assertEquals(List.of(
            "# Theatron",
            "#",
            "# YOU SHOULD NOT NEED TO EDIT THIS FILE.",
            "#",
            "# To connect this server: create it in your Theatron dashboard, copy the link token it shows",
            "# you, and run this on your server console:",
            "#",
            "#     /theatron link <link-token>"
        ), comments);

        YamlConfiguration config = new YamlConfiguration();
        config.loadFromString(source);
        assertEquals(Set.of("engine-url", "product-root-public-key", "auto-update"),
            config.getKeys(false));
    }
}
