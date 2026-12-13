package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.plugin.BuildIdentity;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

final class DynmapProviderLifecycleTest {
    private PluginMock kernel;
    private PluginMock dynmap;
    private ModuleManager manager;

    @BeforeEach
    void setUp() throws IOException {
        MockBukkit.mock();
        kernel = MockBukkit.createMockPlugin("Theatron");
        dynmap = MockBukkit.createMockPlugin("dynmap");
        manager = new ModuleManager(kernel, ignored -> {});
        Path modules = kernel.getDataFolder().toPath().resolve("modules");
        Files.createDirectories(modules);
        writeModule(modules.resolve("map.jar"), "map", FailedDynmapModule.class, true);
        writeModule(modules.resolve("healthy.jar"), "healthy", HealthyModule.class, false);
    }

    @AfterEach
    void tearDown() {
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void incompatibleDynmapFailsOnlyMapAndKeepsTheSelectedProviderEvidence() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertFalse(manager.enabledIds().contains("map"));
        assertTrue(manager.enabledIds().contains("healthy"));
        assertTrue(manager.failedReasons().get("map").contains("configured world"));
        assertEquals(1, manager.providerEvidence().size());
        var candidate = manager.providerEvidence().getFirst().candidate();
        assertEquals("dynmap", candidate.name());
        assertSame(dynmap.getClass().getClassLoader(), candidate.classLoader());
    }

    private static void writeModule(
        Path path,
        String id,
        Class<?> mainClass,
        boolean needsDynmap
    ) throws IOException {
        String provider = needsDynmap ? """
            requires-providers:
              - capability: dynmap.api.v3
                candidates: [dynmap]
                recommended: dynmap
            """ : "";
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
            %sprovides: []
            target: %s
            minecraft-versions: ["%s"]
            hot-unload: true
            """.formatted(
                id, id, mainClass.getName(), provider,
                BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    public static final class FailedDynmapModule implements TheatronModule {
        @Override
        public ProviderProbeResult probeProvider(String capability) {
            if (!ProviderCapabilities.DYNMAP_API_V3.equals(capability)) {
                throw new IllegalArgumentException("unexpected capability " + capability);
            }
            return ProviderProbeResult.failed(
                "Dynmap has no configured world exposing the selected map interface.");
        }
    }

    public static final class HealthyModule implements TheatronModule {}
}
