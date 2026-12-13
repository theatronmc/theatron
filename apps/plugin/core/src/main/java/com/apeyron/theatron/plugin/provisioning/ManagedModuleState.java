package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.plugin.link.Frames;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Atomic ownership ledger for module jars installed by the authenticated release pipeline. */
final class ManagedModuleState {
    record Entry(String id, String version, String key, String sha256) {}

    private static final Gson GSON = new Gson();
    private static final java.lang.reflect.Type MAP_TYPE =
        new TypeToken<LinkedHashMap<String, Entry>>() {}.getType();

    private final Path file;
    private Map<String, Entry> entries;

    ManagedModuleState(Path dataDir) {
        this.file = dataDir.resolve("managed-modules.json");
        this.entries = read(file);
    }

    boolean owns(String id) {
        return entries.containsKey(id);
    }

    Map<String, Entry> snapshot() {
        return Map.copyOf(entries);
    }

    void replace(List<Frames.ModuleRelease> modules) throws Exception {
        Map<String, Entry> replacement = replacementFor(modules);
        Files.createDirectories(file.getParent());
        Path part = file.resolveSibling(file.getFileName() + ".part");
        try (Writer writer = Files.newBufferedWriter(part, StandardCharsets.UTF_8)) {
            GSON.toJson(replacement, MAP_TYPE, writer);
        }
        try {
            Files.move(part, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
            Files.move(part, file, StandardCopyOption.REPLACE_EXISTING);
        }
        entries = replacement;
    }

    Path file() {
        return file;
    }

    void writeReplacement(List<Frames.ModuleRelease> modules, Path destination) throws Exception {
        Files.createDirectories(destination.getParent());
        try (Writer writer = Files.newBufferedWriter(destination, StandardCharsets.UTF_8)) {
            GSON.toJson(replacementFor(modules), MAP_TYPE, writer);
        }
    }

    void reload() {
        entries = read(file);
    }

    private static Map<String, Entry> replacementFor(List<Frames.ModuleRelease> modules) {
        Map<String, Entry> replacement = new LinkedHashMap<>();
        for (Frames.ModuleRelease module : modules) {
            replacement.put(module.id(), new Entry(
                module.id(), module.version(), module.key(), module.sha256()));
        }
        return replacement;
    }

    private static Map<String, Entry> read(Path file) {
        if (!Files.isRegularFile(file)) return new LinkedHashMap<>();
        try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            Map<String, Entry> parsed = GSON.fromJson(reader, MAP_TYPE);
            return parsed == null ? new LinkedHashMap<>() : new LinkedHashMap<>(parsed);
        } catch (Exception ignored) {
            return new LinkedHashMap<>();
        }
    }
}
