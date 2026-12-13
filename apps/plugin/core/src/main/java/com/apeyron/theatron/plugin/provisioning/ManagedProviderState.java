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
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Durable provider ownership ledger; provider filenames are never ownership proof on their own.
 *
 * <p>Each entry records its {@code origin} (ADR-0147 §4): {@code installed} when Theatron placed
 * the jar under its managed filename, {@code adopted} when it is the operator's own jar
 * ({@code file}) that Theatron now updates. A ledger written before origins existed reads as
 * {@code installed}, which is what every entry then was. {@code seed} is the first-install seed a
 * module declared for an installed provider, kept until a module records it done.
 *
 * <p>Readers see an immutable snapshot and never wait: the main thread asks {@code origin} on
 * every join. File I/O happens only under {@link #writeLock}, which no reader takes.
 */
final class ManagedProviderState {
    static final String INSTALLED = "installed";
    static final String ADOPTED = "adopted";

    record Seed(Map<String, String> systemProperties, boolean done) {
        Seed {
            systemProperties = systemProperties == null ? Map.of() : Map.copyOf(systemProperties);
        }
    }

    /**
     * @param sha256              for an adopted entry, the bytes Theatron last staged into the
     *                            operator's file, or null while that file still holds the operator's
     *                            own build
     * @param file                the jar's filename in {@code plugins/}; null for installed (the
     *                            managed filename)
     * @param operatorConfiguration an installed provider whose {@code config.yml} was already there
     *                            when Theatron first placed its jar; null (every older ledger) is false
     */
    record Entry(
        String name, String version, String key, String sha256,
        String origin, String file, Seed seed, Boolean operatorConfiguration
    ) {
        Entry(String name, String version, String key, String sha256) {
            this(name, version, key, sha256, INSTALLED, null, null);
        }

        Entry(String name, String version, String key, String sha256, String origin, String file, Seed seed) {
            this(name, version, key, sha256, origin, file, seed, null);
        }

        boolean adopted() {
            return ADOPTED.equals(origin);
        }

        String fileName() {
            return file != null ? file : Provisioner.managedFileName(name);
        }

        boolean seedPending() {
            return !adopted() && seed != null && !seed.done();
        }

        boolean ownsConfiguration() {
            return !adopted() && !Boolean.TRUE.equals(operatorConfiguration);
        }
    }

    private static final Gson GSON = new Gson();
    private static final java.lang.reflect.Type MAP_TYPE =
        new TypeToken<LinkedHashMap<String, Entry>>() {}.getType();

    private final Path file;
    private final Object writeLock = new Object();
    private volatile Map<String, Entry> entries;

    ManagedProviderState(Path dataDir) {
        file = dataDir.resolve("managed-providers.json");
        entries = read(file);
    }

    boolean owns(String name) {
        return entries.containsKey(name);
    }

    Entry entry(String name) {
        return entries.get(name);
    }

    Path file() {
        return file;
    }

    void replace(
        List<Frames.Dependency> dependencies,
        Path pluginsDir,
        Set<String> explicitlyManaged
    ) throws Exception {
        Path part = file.resolveSibling(file.getFileName() + ".part");
        writeReplacement(dependencies, pluginsDir, explicitlyManaged, part);
        Files.createDirectories(file.getParent());
        try {
            Files.move(part, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
            Files.move(part, file, StandardCopyOption.REPLACE_EXISTING);
        }
        reload();
    }

    /** The pre-origin shape: every explicitly managed dependency is an installed provider. */
    void writeReplacement(
        List<Frames.Dependency> dependencies,
        Path pluginsDir,
        Set<String> explicitlyManaged,
        Path destination
    )
        throws Exception {
        List<Entry> desired = new ArrayList<>();
        for (Frames.Dependency dependency : dependencies) {
            if (!explicitlyManaged.contains(dependency.name())) continue;
            Entry previous = entry(dependency.name());
            desired.add(new Entry(dependency.name(), dependency.version(), dependency.key(),
                dependency.sha256(), INSTALLED, null, previous == null ? null : previous.seed(),
                previous == null ? null : previous.operatorConfiguration()));
        }
        writeReplacement(desired, pluginsDir, destination);
    }

    void writeReplacement(Collection<Entry> desired, Path pluginsDir, Path destination) throws Exception {
        Map<String, Entry> replacement = new LinkedHashMap<>();
        for (Entry entry : desired) replacement.put(entry.name(), entry);
        // LuckPerms is intentionally retained when Permissions management is disabled. Keep its
        // established ownership record too; disabling management is not provider/data deletion.
        Entry retainedLuckPerms = entry("LuckPerms");
        if (retainedLuckPerms != null
            && Files.isRegularFile(pluginsDir.resolve(Provisioner.managedFileName("LuckPerms")))) {
            replacement.putIfAbsent("LuckPerms", retainedLuckPerms);
        }
        write(replacement, destination);
    }

    /** Marks an installed provider's seed done and persists it at once; false when nothing changed. */
    boolean completeSeed(String name) throws Exception {
        synchronized (writeLock) {
            Entry entry = entries.get(name);
            if (entry == null || !entry.seedPending()) return false;
            Map<String, Entry> replacement = new LinkedHashMap<>(entries);
            replacement.put(name, new Entry(entry.name(), entry.version(), entry.key(), entry.sha256(),
                entry.origin(), entry.file(), new Seed(entry.seed().systemProperties(), true),
                entry.operatorConfiguration()));
            Path part = file.resolveSibling(file.getFileName() + ".part");
            write(replacement, part);
            try {
                Files.move(part, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
                Files.move(part, file, StandardCopyOption.REPLACE_EXISTING);
            }
            entries = java.util.Collections.unmodifiableMap(replacement);
            return true;
        }
    }

    /** The system properties of every pending seed, applied by the kernel before providers start. */
    Map<String, String> pendingSeedProperties() {
        Map<String, String> properties = new LinkedHashMap<>();
        for (Entry entry : entries.values()) {
            if (entry.seedPending()) properties.putAll(entry.seed().systemProperties());
        }
        return properties;
    }

    void reload() {
        synchronized (writeLock) {
            entries = read(file);
        }
    }

    Set<String> names() {
        return Set.copyOf(entries.keySet());
    }

    /** Providers whose jar Theatron placed and may therefore remove. */
    Set<String> installedNames() {
        Set<String> installed = new java.util.HashSet<>();
        entries.values().stream().filter(entry -> !entry.adopted()).forEach(entry -> installed.add(entry.name()));
        return Set.copyOf(installed);
    }

    Map<String, Entry> snapshot() {
        return Map.copyOf(entries);
    }

    private static void write(Map<String, Entry> replacement, Path destination) throws Exception {
        Files.createDirectories(destination.getParent());
        try (Writer writer = Files.newBufferedWriter(destination, StandardCharsets.UTF_8)) {
            GSON.toJson(replacement, MAP_TYPE, writer);
        }
    }

    private static Map<String, Entry> read(Path file) {
        if (!Files.isRegularFile(file)) return Map.of();
        try (Reader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            Map<String, Entry> parsed = GSON.fromJson(reader, MAP_TYPE);
            if (parsed == null) return Map.of();
            Map<String, Entry> normalized = new LinkedHashMap<>();
            // A ledger written before origins existed recorded only jars Theatron placed itself.
            parsed.forEach((name, entry) -> normalized.put(name, ADOPTED.equals(entry.origin()) ? entry
                : new Entry(entry.name(), entry.version(), entry.key(), entry.sha256(),
                    INSTALLED, null, entry.seed(), entry.operatorConfiguration())));
            return java.util.Collections.unmodifiableMap(normalized);
        } catch (Exception ignored) {
            return Map.of();
        }
    }
}
