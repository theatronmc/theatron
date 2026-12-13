package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.BuildIdentity;
import org.bukkit.plugin.Plugin;
import org.bukkit.plugin.PluginDescriptionFile;
import org.bukkit.plugin.java.JavaPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class WorldEditProviderSelectionTest {
    private static final ProviderRequirement WORLD_EDIT = new ProviderRequirement(
        "worldedit.api.v7", List.of("FastAsyncWorldEdit", "WorldEdit"), "FastAsyncWorldEdit");
    private PluginMock theatron;
    private ModuleManager manager;
    private Path modules;

    @BeforeEach
    void setUp() throws Exception {
        MockBukkit.mock();
        theatron = MockBukkit.createMockPlugin("Theatron");
        manager = new ModuleManager(theatron, ignored -> {});
        modules = theatron.getDataFolder().toPath().resolve("modules");
        Files.createDirectories(modules);
        writeModule(modules.resolve("regions.jar"), PassingRegionsModule.class);
    }

    @AfterEach
    void tearDown() {
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void faweProvidingWorldEditIsOneCandidateAndItsClassloaderIsSelected() throws Exception {
        Plugin fawe = provider(FawePlugin.class, "FastAsyncWorldEdit", "2.15.4", "WorldEdit");

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertTrue(manager.enabledIds().contains("regions"));
        assertEquals(1, manager.providerEvidence().size());
        var evidence = manager.providerEvidence().getFirst();
        assertEquals("FastAsyncWorldEdit", evidence.candidate().name());
        assertSame(fawe.getClass().getClassLoader(), evidence.candidate().classLoader());
    }

    @Test
    void aliasesFromTheSamePaperPluginObjectAreDeduplicatedByIdentity() throws Exception {
        Plugin fawe = provider(FawePlugin.class, "FastAsyncWorldEdit", "2.15.4", "WorldEdit");

        var candidates = ModuleManager.providerCandidates(WORLD_EDIT, List.of(fawe, fawe));

        assertEquals(List.of(fawe), candidates);
    }

    @Test
    void twoDistinctPaperPluginObjectsRemainAConflictEvenWhenOneAdvertisesTheAlias() throws Exception {
        Plugin worldEdit = provider(WorldEditPlugin.class, "WorldEdit", "7.3.9", null);
        Plugin fawe = provider(FawePlugin.class, "FastAsyncWorldEdit", "2.15.4", "WorldEdit");

        var candidates = ModuleManager.providerCandidates(WORLD_EDIT, List.of(worldEdit, fawe));

        assertEquals(2, candidates.size());
        assertSame(worldEdit, candidates.get(0));
        assertSame(fawe, candidates.get(1));
    }

    @Test
    void ordinaryWorldEditProvidesTheSameProviderNeutralRegionsModule() throws Exception {
        Plugin worldEdit = provider(WorldEditPlugin.class, "WorldEdit", "7.3.9", null);

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertTrue(manager.enabledIds().contains("regions"));
        assertEquals("WorldEdit", manager.providerEvidence().getFirst().candidate().name());
        assertSame(worldEdit.getClass().getClassLoader(),
            manager.providerEvidence().getFirst().candidate().classLoader());
    }

    @Test
    void distinctWorldEditAndFaweInstancesAreAnIncompatibleConflict() throws Exception {
        provider(WorldEditPlugin.class, "WorldEdit", "7.3.9", null);
        provider(FawePlugin.class, "FastAsyncWorldEdit", "2.15.4", "WorldEdit");

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertFalse(manager.enabledIds().contains("regions"));
        assertTrue(manager.failedReasons().get("regions").contains("multiple enabled candidates"));
        assertEquals(java.util.Set.of("FastAsyncWorldEdit", "WorldEdit"),
            manager.providerEvidence().stream()
                .map(evidence -> evidence.candidate().name())
                .collect(java.util.stream.Collectors.toSet()));
    }

    @Test
    void providerLinkageFailureRefusesOnlyRegionsInsteadOfEscapingTheKernel() throws Exception {
        provider(WorldEditPlugin.class, "WorldEdit", "7.3.9", null);
        Files.delete(modules.resolve("regions.jar"));
        writeModule(modules.resolve("regions.jar"), LinkageFailingRegionsModule.class);
        writeHealthyModule(modules.resolve("healthy.jar"));

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertFalse(manager.enabledIds().contains("regions"));
        assertTrue(manager.enabledIds().contains("healthy"));
        assertTrue(manager.failedReasons().get("regions").contains("NoSuchMethodError"));
    }

    @Test
    void physicalWorldEditJarRejectedByPaperStillBlocksRegionsWithoutTouchingEitherJar() throws Exception {
        Plugin fawe = provider(FawePlugin.class, "FastAsyncWorldEdit", "2.15.4", "WorldEdit");
        Path plugins = theatron.getDataFolder().toPath().getParent();
        Path worldEditJar = providerJar(
            plugins.resolve("WorldEdit.jar"), "WorldEdit", "7.3.9", null);
        // MockBukkit creates a placeholder file for the loaded plugin. Overwrite that exact path
        // so the fixture models Paper's readable FAWE jar instead of introducing a third,
        // intentionally malformed candidate beside the two jars under test.
        Path faweJar = providerJar(
            plugins.resolve("FastAsyncWorldEdit-2.15.4.jar"),
            "FastAsyncWorldEdit", "2.15.4", "WorldEdit");
        writeHealthyModule(modules.resolve("healthy.jar"));

        ModuleManagerTestSupport.loadAndWait(manager);

        assertTrue(fawe.isEnabled());
        assertFalse(manager.enabledIds().contains("regions"));
        assertTrue(manager.enabledIds().contains("healthy"));
        assertTrue(manager.failedReasons().get("regions").toLowerCase(java.util.Locale.ROOT)
            .contains("multiple provider jars"));
        assertTrue(Files.exists(worldEditJar));
        assertTrue(Files.exists(faweJar));
    }

    private static <T extends JavaPlugin> Plugin provider(
        Class<T> type,
        String name,
        String version,
        String providedIdentity
    ) throws Exception {
        String provides = providedIdentity == null ? "" : "provides: [" + providedIdentity + "]\n";
        PluginDescriptionFile descriptor = new PluginDescriptionFile(new StringReader("""
            name: %s
            main: %s
            version: %s
            api-version: '1.21'
            %s
            """.formatted(name, type.getName(), version, provides)));
        return MockBukkit.loadWith(type, descriptor);
    }

    private static void writeModule(Path path, Class<?> mainClass) throws IOException {
        writeModule(path, "regions", mainClass, """
            requires-providers:
              - capability: worldedit.api.v7
                candidates: [FastAsyncWorldEdit, WorldEdit]
                recommended: FastAsyncWorldEdit
            """);
    }

    private static void writeHealthyModule(Path path) throws IOException {
        writeModule(path, "healthy", HealthyModule.class, "");
    }

    private static Path providerJar(Path path, String name, String version, String providedIdentity)
        throws IOException {
        String provides = providedIdentity == null ? "" : "provides: [" + providedIdentity + "]\n";
        String descriptor = "name: " + name + "\nversion: " + version
            + "\nmain: test.Provider\n" + provides;
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("paper-plugin.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
        return path;
    }

    private static void writeModule(Path path, String id, Class<?> mainClass, String providers)
        throws IOException {
        String descriptor = """
            id: %s
            name: %s
            version: 1.0.0
            main: %s
            api: 1
            requires-modules: []
            soft-depends-modules: []
            requires-plugins: []
            soft-depends-plugins: []
            %s
            provides: []
            target: %s
            minecraft-versions: ["%s"]
            hot-unload: true
            """.formatted(id, id, mainClass.getName(), providers,
            BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    public static class WorldEditPlugin extends JavaPlugin {}
    public static class FawePlugin extends JavaPlugin {}

    public static final class PassingRegionsModule implements TheatronModule {
        @Override public ProviderProbeResult probeProvider(String capability) {
            return ProviderProbeResult.passed();
        }
    }

    public static final class LinkageFailingRegionsModule implements TheatronModule {
        @Override public ProviderProbeResult probeProvider(String capability) {
            throw new NoSuchMethodError("changed WorldEdit API");
        }
    }

    public static final class HealthyModule implements TheatronModule {
        @Override public void onLoad(ModuleContext context) {}
    }
}
