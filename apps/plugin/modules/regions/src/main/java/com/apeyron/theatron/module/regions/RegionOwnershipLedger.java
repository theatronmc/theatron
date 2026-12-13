package com.apeyron.theatron.module.regions;

import com.sk89q.worldguard.protection.regions.ProtectedRegion;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Properties;

/** Current ownership format only; parsing completes before any native state is touched. */
final class RegionOwnershipLedger {
    record Entry(String providerId, String world, String revision) {
        Entry {
            if (!field(providerId) || !ProtectedRegion.isValidId(providerId) || !field(world) || !field(revision))
                throw new IllegalArgumentException("Region ownership requires provider id, world and revision");
        }
    }
    private RegionOwnershipLedger() {}
    static Map<String, Entry> read(File file) {
        if (file == null || !file.exists()) return Map.of();
        var properties = new Properties() {
            @Override public synchronized Object put(Object key, Object value) {
                if (containsKey(key)) throw new IllegalArgumentException("Duplicate Region ownership key");
                return super.put(key, value);
            }
        };
        try (var input = new FileInputStream(file)) {
            properties.load(input);
            Map<String, Entry> entries = new LinkedHashMap<>();
            for (String key : properties.stringPropertyNames().stream().sorted().toList()) {
                String[] value = properties.getProperty(key).split("\\t", -1);
                if (value.length != 3) throw new IllegalArgumentException("Obsolete or incomplete Region ownership record");
                entries.put(key, new Entry(value[0], value[1], value[2]));
            }
            validate(entries);
            return Map.copyOf(entries);
        } catch (IOException | IllegalArgumentException failure) {
            throw new IllegalStateException("Managed Region ownership ledger is invalid or unreadable", failure);
        }
    }
    static void write(File file, Map<String, Entry> entries) {
        validate(entries);
        if (file == null) return;
        var parent = file.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs())
            throw new IllegalStateException("Could not create managed Region ledger directory");
        var temporary = new File(file.getPath() + ".tmp");
        var properties = new Properties();
        entries.forEach((key, value) -> properties.setProperty(key,
            value.providerId() + "\t" + value.world() + "\t" + value.revision()));
        try {
            try (var output = new FileOutputStream(temporary)) {
                properties.store(output, "Theatron-owned WorldGuard Region ids");
                output.getFD().sync();
            }
            Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException failure) {
            throw new IllegalStateException("Could not persist managed Region ownership ledger", failure);
        } finally {
            if (temporary.exists()) temporary.delete();
        }
    }
    private static void validate(Map<String, Entry> entries) {
        var identities = new HashSet<java.util.List<String>>();
        entries.forEach((key, value) -> {
            if (key == null || key.isBlank() || value == null
                || !identities.add(java.util.List.of(value.world(), value.providerId())))
                throw new IllegalArgumentException("Region ownership contains missing or ambiguous identities");
        });
    }
    private static boolean field(String value) {
        return value != null && !value.isBlank() && value.indexOf('\t') < 0 && value.indexOf('\n') < 0 && value.indexOf('\r') < 0;
    }
}
