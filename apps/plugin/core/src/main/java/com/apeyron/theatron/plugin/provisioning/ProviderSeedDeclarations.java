package com.apeyron.theatron.plugin.provisioning;

import org.bukkit.configuration.file.YamlConfiguration;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipFile;

/**
 * The first-install seeds Runtime Modules declare for providers, read from their verified jars'
 * {@code theatron-module.yml} (ADR-0147 §7):
 *
 * <pre>
 * provider-seeds:
 *   - provider: Geyser-Spigot
 *     system-properties:
 *       geyserUdpPort: server
 * </pre>
 *
 * <p>Declarative on purpose: the kernel applies the properties in its own {@code onEnable}, before
 * any provider starts and before any module is loaded. What the seed does after the provider ran
 * belongs to the module, which then records it done.
 *
 * <p>A seed sets JVM-wide state, so only the exact provider, property and value in {@link #ALLOWED}
 * are accepted; a declaration naming anything else is refused whole. A refused or malformed
 * declaration never fails a batch.
 */
final class ProviderSeedDeclarations {
    private static final int MAX_DESCRIPTOR_BYTES = 64 * 1024;
    /** Provider → property → accepted values. Extending it is a reviewed kernel change. */
    static final Map<String, Map<String, Set<String>>> ALLOWED =
        Map.of("Geyser-Spigot", Map.of("geyserUdpPort", Set.of("server")));

    private ProviderSeedDeclarations() {}

    /** Provider name → its declared system properties, merged over every jar. */
    static Map<String, Map<String, String>> read(List<Path> moduleJars) {
        Map<String, Map<String, String>> seeds = new LinkedHashMap<>();
        for (Path jar : moduleJars) {
            try {
                readOne(jar).forEach((provider, properties) ->
                    seeds.computeIfAbsent(provider, ignored -> new LinkedHashMap<>()).putAll(properties));
            } catch (Exception ignored) {
                // An unreadable jar declares nothing; ModuleManager reports the jar itself.
            }
        }
        return seeds;
    }

    static Map<String, Map<String, String>> readOne(Path jar) throws Exception {
        Map<String, Map<String, String>> seeds = new LinkedHashMap<>();
        if (!Files.isRegularFile(jar)) return seeds;
        try (ZipFile zip = new ZipFile(jar.toFile())) {
            var entry = zip.getEntry("theatron-module.yml");
            if (entry == null || entry.getSize() > MAX_DESCRIPTOR_BYTES) return seeds;
            YamlConfiguration descriptor;
            try (var reader = new InputStreamReader(zip.getInputStream(entry), StandardCharsets.UTF_8)) {
                descriptor = YamlConfiguration.loadConfiguration(reader);
            }
            for (Map<?, ?> declaration : descriptor.getMapList("provider-seeds")) {
                if (!(declaration.get("provider") instanceof String provider)) continue;
                Map<String, Set<String>> allowed = ALLOWED.get(provider);
                if (allowed == null) continue;
                Map<String, String> properties = new LinkedHashMap<>();
                boolean refused = false;
                if (declaration.get("system-properties") instanceof Map<?, ?> declared) {
                    for (var property : declared.entrySet()) {
                        String name = String.valueOf(property.getKey());
                        String value = String.valueOf(property.getValue());
                        if (!allowed.getOrDefault(name, Set.of()).contains(value)) refused = true;
                        properties.put(name, value);
                    }
                }
                if (!refused) seeds.computeIfAbsent(provider, ignored -> new LinkedHashMap<>()).putAll(properties);
            }
        }
        return seeds;
    }
}
