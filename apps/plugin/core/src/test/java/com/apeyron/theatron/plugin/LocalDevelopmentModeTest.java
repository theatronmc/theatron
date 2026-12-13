package com.apeyron.theatron.plugin;

import static org.junit.jupiter.api.Assertions.*;
import org.bukkit.configuration.file.YamlConfiguration;
import org.junit.jupiter.api.Test;

final class LocalDevelopmentModeTest {
    @Test
    void staysDisabledUnlessExplicitlyEnabled() {
        YamlConfiguration config = new YamlConfiguration();
        config.set("engine-url", "https://engine.theatronmc.com");
        assertFalse(LocalDevelopmentMode.from(config).enabled());
    }

    @Test
    void acceptsExplicitLoopbackEngines() {
        for (String url : new String[] {
            "http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"
        }) {
            YamlConfiguration config = new YamlConfiguration();
            config.set("engine-url", url);
            config.set("local-development", true);
            assertTrue(LocalDevelopmentMode.from(config).enabled(), url);
        }
    }

    @Test
    void refusesRemoteEngines() {
        YamlConfiguration config = new YamlConfiguration();
        config.set("engine-url", "https://engine.theatronmc.com");
        config.set("local-development", true);
        assertThrows(IllegalStateException.class, () -> LocalDevelopmentMode.from(config));
    }
}
