package com.apeyron.theatron.plugin.module;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.plugin.BuildIdentity;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;
import java.util.logging.Handler;
import java.util.logging.Level;
import java.util.logging.LogRecord;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Incident 2026-10-17: Citizens disabled itself, so `npc` failed on its provider and `gesture`
 * failed only because it requires `npc`. Both are provider-scoped; an unrelated missing module is not.
 */
final class ModuleProviderScopedFailureTest {
    private PluginMock theatron;
    private ModuleManager manager;
    private final List<LogRecord> severe = new ArrayList<>();
    private final Handler capture = new Handler() {
        @Override public void publish(LogRecord record) {
            if (record.getLevel() == Level.SEVERE) severe.add(record);
        }
        @Override public void flush() {}
        @Override public void close() {}
    };

    @BeforeEach
    void setUp() throws IOException {
        MockBukkit.mock();
        theatron = MockBukkit.createMockPlugin("Theatron");
        PluginMock citizens = MockBukkit.createMockPlugin("Citizens");
        MockBukkit.getMock().getPluginManager().disablePlugin(citizens);
        theatron.getLogger().addHandler(capture);
        manager = new ModuleManager(theatron, ignored -> {});
        Path modules = theatron.getDataFolder().toPath().resolve("modules");
        Files.createDirectories(modules);
        writeModule(modules.resolve("npc.jar"), "npc", "[]", """
            requires-providers:
              - capability: citizens.api.v2
                candidates: [Citizens]
                recommended: Citizens
            """);
        writeModule(modules.resolve("content.jar"), "content", "[]", "");
        writeModule(modules.resolve("gesture.jar"), "gesture", "[npc, content]", "");
        writeModule(modules.resolve("quest.jar"), "quest", "[absent]", "");
    }

    @AfterEach
    void tearDown() {
        theatron.getLogger().removeHandler(capture);
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void aDisabledProviderAndItsDependantsAreProviderScopedButAnUnrelatedGapIsNot() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertEquals(Set.of("content"), manager.enabledIds());
        assertEquals(Set.of("npc", "gesture", "quest"), manager.failedReasons().keySet());
        assertTrue(manager.failedReasons().get("npc").contains("the detected provider is disabled"));
        assertEquals(Set.of("npc", "gesture"), manager.providerScopedFailureIds());
    }

    @Test
    void aRescanRepeatingTheSameFailuresKeepsTheirScopeAndLogsThemOnce() throws Exception {
        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());
        int firstBatch = severe.size();
        assertTrue(firstBatch > 0);

        ModuleManagerTestSupport.loadAndWait(manager, java.util.Map.of());

        assertEquals(Set.of("npc", "gesture"), manager.providerScopedFailureIds());
        assertEquals(firstBatch, severe.size(), "an unchanged failure set must not be logged again");
    }

    private static void writeModule(Path path, String id, String requiredModules, String providers) throws IOException {
        String descriptor = """
            id: %s
            name: %s
            version: 1.0.0
            main: %s
            api: 1
            requires-modules: %s
            soft-depends-modules: []
            requires-plugins: []
            %s
            provides: []
            target: %s
            minecraft-versions: ["%s"]
            hot-unload: true
            """.formatted(id, id, PlainModule.class.getName(), requiredModules, providers.strip(),
                BuildIdentity.target(), BuildIdentity.minecraftVersion());
        try (JarOutputStream jar = new JarOutputStream(Files.newOutputStream(path))) {
            jar.putNextEntry(new JarEntry("theatron-module.yml"));
            jar.write(descriptor.getBytes(StandardCharsets.UTF_8));
            jar.closeEntry();
        }
    }

    public static final class PlainModule implements TheatronModule {
        @Override public void onLoad(ModuleContext context) {}
        @Override public void onEnable() {}
        @Override public void onDisable() {}
    }
}
