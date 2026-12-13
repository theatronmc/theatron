package com.apeyron.theatron.module.hud;

import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import org.bukkit.configuration.file.YamlConfiguration;

/** YAML persistence; callers serialize access off the Paper thread. */
class HudPreferenceFile {
    private final Path file;
    HudPreferenceFile(Path file) { this.file = file; }

    Map<UUID, Boolean> read() throws IOException {
        Map<UUID, Boolean> values = new HashMap<>();
        if (!Files.isRegularFile(file)) return values;
        YamlConfiguration yaml = YamlConfiguration.loadConfiguration(file.toFile());
        for (String key : yaml.getKeys(false)) try {
            values.put(UUID.fromString(key), yaml.getBoolean(key));
        } catch (IllegalArgumentException ignored) {}
        return values;
    }

    void write(Map<UUID, Boolean> values) throws IOException {
        YamlConfiguration yaml = new YamlConfiguration();
        values.forEach((id, enabled) -> yaml.set(id.toString(), enabled));
        Files.createDirectories(file.getParent());
        Path temporary = Files.createTempFile(file.getParent(), ".players-", ".yml");
        try {
            yaml.save(temporary.toFile());
            try { Files.move(temporary, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE); }
            catch (AtomicMoveNotSupportedException ignored) { Files.move(temporary, file, StandardCopyOption.REPLACE_EXISTING); }
        } finally { Files.deleteIfExists(temporary); }
    }
}
