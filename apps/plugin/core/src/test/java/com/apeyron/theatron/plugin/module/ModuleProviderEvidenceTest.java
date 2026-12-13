package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.plugin.BuildIdentity;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.plugin.PluginMock;
import org.bukkit.plugin.Plugin;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ModuleProviderEvidenceTest {
    private static final AtomicInteger PROBES = new AtomicInteger();
    private static boolean probePasses;
    private static Plugin probedProvider;
    private PluginMock theatron;
    private ModuleManager manager;

    @BeforeEach
    void setUp() throws IOException {
        MockBukkit.mock();
        theatron = MockBukkit.createMockPlugin("Theatron");
        MockBukkit.createMockPlugin("packetevents");
        manager = new ModuleManager(theatron, ignored -> {});
        PROBES.set(0);
        probePasses = true;
        probedProvider = null;
        Path modules = theatron.getDataFolder().toPath().resolve("modules");
        Files.createDirectories(modules);
        writeModule(modules.resolve("conversation.jar"), "conversation");
        writeModule(modules.resolve("hud.jar"), "hud");
    }

    @AfterEach
    void tearDown() {
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void modulesSharingOneProviderInstanceReuseOneProbeAndOneEvidenceRow() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertTrue(manager.enabledIds().containsAll(List.of("conversation", "hud")));
        assertEquals(1, PROBES.get());
        assertEquals(1, manager.providerEvidence().size());
        assertEquals(List.of("conversation", "hud"), manager.providerEvidence().getFirst().moduleIds());
        assertEquals(ProviderCapabilities.PACKET_EVENTS_API_V2,
            manager.providerEvidence().getFirst().requirement().capability());
        assertSame(MockBukkit.getMock().getPluginManager().getPlugin("packetevents"), probedProvider);
    }

    @Test
    void aResolutionChangeRerunsTheProbeInsteadOfKeepingPermanentEvidence() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());
        assertEquals(1, PROBES.get());

        probePasses = false;
        manager.refreshProviderEvidence();

        assertEquals(2, PROBES.get());
        assertEquals(List.of("conversation", "hud"), manager.providerEvidence().getFirst().moduleIds());
        assertTrue(manager.providerEvidence().getFirst().candidate().probe().reason()
            .contains("player manager unavailable"));
    }

    @Test
    void failedSharedProbeIsReusedForBothConsumersWhileAnIndependentModuleStarts() throws Exception {
        probePasses = false;
        Path modules = theatron.getDataFolder().toPath().resolve("modules");
        writeIndependentModule(modules.resolve("independent.jar"), "independent");

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertEquals(1, PROBES.get());
        assertEquals(java.util.Set.of("independent"), manager.enabledIds());
        assertTrue(manager.failedReasons().keySet().containsAll(List.of("conversation", "hud")));
        assertEquals(List.of("conversation", "hud"), manager.providerEvidence().getFirst().moduleIds());
        assertTrue(manager.providerEvidence().getFirst().candidate().probe().reason()
            .contains("player manager unavailable"));
    }

    @Test
    void refreshingLoadedProvidersDoesNotEraseEvidenceForProviderBlockedModules() throws Exception {
        probePasses = false;
        Path modules = theatron.getDataFolder().toPath().resolve("modules");
        writeIndependentModule(modules.resolve("independent.jar"), "independent");
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        var refreshed = manager.refreshProviderEvidence();

        assertEquals(1, PROBES.get());
        assertEquals(1, refreshed.size());
        assertEquals(List.of("conversation", "hud"), refreshed.getFirst().moduleIds());
        assertTrue(refreshed.getFirst().candidate().probe().reason()
            .contains("player manager unavailable"));
    }

    private static void writeModule(Path path, String id) throws IOException {
        String descriptor = """
            id: %s
            name: %s
            version: 1.0.0
            main: %s
            api: 1
            requires-modules: []
            soft-depends-modules: []
            requires-plugins: []
            soft-depends-plugins: [packetevents]
            requires-providers:
              - capability: packetevents.api.v2
                candidates: [packetevents]
                recommended: packetevents
            provides: []
            target: %s
            minecraft-versions: ["%s"]
            hot-unload: true
            """.formatted(id, id, SharedProbeModule.class.getName(),
                BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    private static void writeIndependentModule(Path path, String id) throws IOException {
        String descriptor = """
            id: %s
            name: %s
            version: 1.0.0
            main: %s
            api: 1
            requires-modules: []
            soft-depends-modules: []
            requires-plugins: []
            provides: []
            target: %s
            minecraft-versions: ["%s"]
            hot-unload: true
            """.formatted(id, id, IndependentModule.class.getName(),
                BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    public static final class SharedProbeModule implements TheatronModule {
        @Override public void onLoad(ModuleContext context) {}
        @Override public void onEnable() {}
        @Override public void onDisable() {}

        @Override
        public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
            PROBES.incrementAndGet();
            probedProvider = selectedProvider;
            return probePasses ? ProviderProbeResult.passed()
                : ProviderProbeResult.failed("PacketEvents player manager unavailable");
        }
    }

    public static final class IndependentModule implements TheatronModule {
        @Override public void onLoad(ModuleContext context) {}
        @Override public void onEnable() {}
        @Override public void onDisable() {}
    }
}
