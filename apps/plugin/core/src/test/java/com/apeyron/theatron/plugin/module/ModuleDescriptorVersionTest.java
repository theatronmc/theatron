package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.plugin.BuildIdentity;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.bukkit.configuration.file.YamlConfiguration;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ModuleDescriptorVersionTest {

    @Test
    void moduleCompatibilityUsesExactMinecraftVersions() {
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("id", "content");
        yaml.set("version", "0.2.1-alpha.1");
        yaml.set("main", "com.apeyron.ContentModule");
        yaml.set("api", 1);
        yaml.set("target", "paper-1.21.4");
        yaml.set("minecraft-versions", List.of("1.21.4"));

        ModuleDescriptor descriptor = ModuleDescriptor.parse(yaml);

        assertTrue(descriptor.supportsMinecraft("1.21.4"));
        assertFalse(descriptor.supportsMinecraft("26.2"));
        assertFalse(descriptor.supportsMinecraft("26.1.2"));
    }

    @Test
    void optionalPluginDependenciesAreParsedSeparatelyFromRequiredPlugins() {
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("id", "map");
        yaml.set("version", "0.2.5");
        yaml.set("main", "com.apeyron.MapModule");
        yaml.set("api", 1);
        yaml.set("target", "paper-1.21.4");
        yaml.set("minecraft-versions", List.of("1.21.4"));
        yaml.set("requires-plugins", List.of());
        yaml.set("soft-depends-plugins", List.of("dynmap"));

        ModuleDescriptor descriptor = ModuleDescriptor.parse(yaml);

        assertEquals(List.of(), descriptor.requiredPlugins());
        assertEquals(List.of("dynmap"), descriptor.softPluginDependencies());
    }

    @Test
    void providedRuntimeCapabilitiesAreParsedFromTheModuleDescriptor() {
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("id", "regions");
        yaml.set("version", "0.2.5");
        yaml.set("main", "com.apeyron.RegionsModule");
        yaml.set("api", 1);
        yaml.set("target", "paper-1.21.4");
        yaml.set("minecraft-versions", List.of("1.21.4"));
        yaml.set("provides", List.of("regions", "player", "teleport"));

        ModuleDescriptor descriptor = ModuleDescriptor.parse(yaml);

        assertEquals(List.of("regions", "player", "teleport"), descriptor.provides());
    }

    @Test
    void providerRequirementsAreParsedWithoutRemovingLegacyPluginRequirements() {
        YamlConfiguration yaml = new YamlConfiguration();
        yaml.set("id", "regions");
        yaml.set("version", "0.3.0");
        yaml.set("main", "com.apeyron.RegionsModule");
        yaml.set("api", 1);
        yaml.set("target", "paper-1.21.4");
        yaml.set("minecraft-versions", List.of("1.21.4"));
        yaml.set("requires-plugins", List.of("FastAsyncWorldEdit"));
        yaml.set("requires-providers", List.of(java.util.Map.of(
            "capability", "worldedit.api.v7",
            "candidates", List.of("WorldEdit", "FastAsyncWorldEdit"),
            "recommended", "FastAsyncWorldEdit"
        )));

        ModuleDescriptor descriptor = ModuleDescriptor.parse(yaml);

        assertEquals(List.of("FastAsyncWorldEdit"), descriptor.requiredPlugins());
        assertEquals("worldedit.api.v7", descriptor.providerRequirements().getFirst().capability());
        assertEquals(
            List.of("FastAsyncWorldEdit", "WorldEdit"),
            descriptor.providerRequirements().getFirst().candidates());
        assertEquals("FastAsyncWorldEdit", descriptor.providerRequirements().getFirst().recommended());
    }

    @Test
    void moduleCompatibilityIsRequiredAndNonEmpty() {
        YamlConfiguration missing = new YamlConfiguration();
        missing.set("id", "content");
        missing.set("version", "0.2.1-alpha.1");
        missing.set("main", "com.apeyron.ContentModule");
        missing.set("api", 1);

        assertThrows(IllegalArgumentException.class, () -> ModuleDescriptor.parse(missing));

        missing.set("minecraft-versions", List.of());
        assertThrows(IllegalArgumentException.class, () -> ModuleDescriptor.parse(missing));
    }

    @Test
    void incompatibleModuleJarIsRejectedDuringInspectionBeforeMainClassLoading(@TempDir Path tempDir) throws Exception {
        Path jar = tempDir.resolve("theatron-content.jar");
        try (JarOutputStream output = new JarOutputStream(Files.newOutputStream(jar))) {
            output.putNextEntry(new JarEntry("theatron-module.yml"));
            output.write("""
                id: content
                version: 0.2.1-alpha.1
                main: com.apeyron.DoesNotExist
                api: 1
                target: %s
                minecraft-versions: ["1.21.4"]
                """.formatted(BuildIdentity.target()).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            output.closeEntry();
        }

        IllegalArgumentException error = assertThrows(
            IllegalArgumentException.class,
            () -> ModuleManager.inspectCompatibleDescriptor(jar, "26.2"));

        assertTrue(error.getMessage().contains("server is 26.2"));
    }

    @Test
    void moduleFromAnotherBuildTargetIsRejectedBeforeClassLoading(@TempDir Path tempDir) throws Exception {
        Path jar = tempDir.resolve("theatron-content.jar");
        try (JarOutputStream output = new JarOutputStream(Files.newOutputStream(jar))) {
            output.putNextEntry(new JarEntry("theatron-module.yml"));
            output.write("""
                id: content
                version: 0.2.5
                main: com.apeyron.DoesNotExist
                api: 1
                target: wrong-target
                minecraft-versions: ["%s"]
                """.formatted(BuildIdentity.minecraftVersion()).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            output.closeEntry();
        }

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
            () -> ModuleManager.inspectCompatibleDescriptor(jar, BuildIdentity.minecraftVersion()));
        assertTrue(error.getMessage().contains("kernel is " + BuildIdentity.target()));
    }

    @Test
    void moduleDescriptorsFollowThePluginReleaseVersion() throws Exception {
        Path pluginRoot = Path.of(System.getProperty("user.dir")).getParent();
        List<Path> descriptors = moduleDescriptors(pluginRoot);
        assertFalse(descriptors.isEmpty(), "No Theatron module descriptors found");

        List<String> mismatches = new ArrayList<>();
        for (Path descriptor : descriptors) {
            String moduleVersion = property(descriptor, "version");
            if (!"${version}".equals(moduleVersion)) {
                mismatches.add(pluginRoot.relativize(descriptor) + " declares " + moduleVersion);
            }
        }
        assertEquals(List.of(), mismatches);
    }

    @Test
    void everyFirstPartyModuleDeclaresTheCertifiedMinecraftMatrix() throws Exception {
        Path pluginRoot = Path.of(System.getProperty("user.dir")).getParent();
        List<String> mismatches = new ArrayList<>();

        for (Path descriptor : moduleDescriptors(pluginRoot)) {
            YamlConfiguration yaml = YamlConfiguration.loadConfiguration(descriptor.toFile());
            if (!List.of("${minecraftVersion}").equals(yaml.getStringList("minecraft-versions")) ||
                !"${target}".equals(yaml.getString("target"))) {
                mismatches.add(pluginRoot.relativize(descriptor).toString());
            }
        }

        assertEquals(List.of(), mismatches);
    }

    @Test
    void firstPartyModuleDescriptorsCoverPublishPreflightCapabilitiesTheyActuallyImplement() throws Exception {
        Path pluginRoot = Path.of(System.getProperty("user.dir")).getParent();
        Set<String> provided = new LinkedHashSet<>();

        for (Path descriptor : moduleDescriptors(pluginRoot)) {
            YamlConfiguration yaml = YamlConfiguration.loadConfiguration(descriptor.toFile());
            provided.addAll(yaml.getStringList("provides"));
        }

        assertTrue(provided.containsAll(Set.of(
            "effects",
            "gameplay",
            "inventory",
            "mob",
            "npc",
            "particles",
            "player",
            "sound",
            "teleport",
            "world"
        )));
        assertFalse(provided.contains("boss"));
        assertFalse(provided.contains("marketplace"));
        assertFalse(provided.contains("paste"));
    }

    private static String property(Path file, String key) throws Exception {
        String prefix = key + ":";
        String gradlePrefix = key + " =";
        return Files.readAllLines(file).stream()
            .map(String::trim)
            .filter(line -> line.startsWith(prefix) || line.startsWith(gradlePrefix))
            .findFirst()
            .map(line -> line.substring(line.indexOf(line.contains(":") ? ':' : '=') + 1).trim())
            .orElseThrow(() -> new IllegalStateException(file + " has no " + key));
    }

    private static List<Path> moduleDescriptors(Path pluginRoot) throws Exception {
        try (var paths = Files.walk(pluginRoot.resolve("modules"))) {
            return paths
                .filter(path -> path.endsWith(Path.of("src/main/resources/theatron-module.yml")))
                .sorted(Comparator.comparing(Path::toString))
                .toList();
        }
    }
}
