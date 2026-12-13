package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.files.ChangeOutcome;
import com.apeyron.theatron.api.files.FileChange;
import com.apeyron.theatron.api.files.ServerFileChanges;
import java.io.File;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.bukkit.plugin.java.JavaPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.plugin.PluginMock;

final class ModuleServerFileChangesTest {
    private PluginMock plugin;
    private ModuleManager manager;

    @BeforeEach
    void setUp() {
        MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("Theatron");
        manager = new ModuleManager(plugin, ignored -> {});
    }

    @AfterEach
    void tearDown() {
        manager.close();
        MockBukkit.unmock();
    }

    @Test
    void theWriteSurfaceDeniesTheJarThisKernelRunsFrom() throws Exception {
        Method getFile = JavaPlugin.class.getDeclaredMethod("getFile");
        getFile.setAccessible(true);
        Path jar = ((File) getFile.invoke(plugin)).toPath();
        Path plugins = jar.getParent();
        Path root = plugins.getParent();
        Files.write(jar, new byte[] {1});
        Path other = Files.write(plugins.resolve("Other.jar"), new byte[] {1});
        ServerFileChanges changes = new ModuleContextImpl(plugin, manager, descriptor("diagnostics"))
            .serverFileChanges().orElseThrow();
        String sha = changes.read(relative(root, other)).sha256();

        assertEquals(ChangeOutcome.DENIED, changes.preview(new FileChange.Delete(relative(root, jar), sha)).outcome());
        assertEquals(ChangeOutcome.APPLIED, changes.preview(new FileChange.Delete(relative(root, other), sha)).outcome());
    }

    @Test
    void onlyTheDiagnosticsModuleIdReceivesTheWriteSurface() {
        for (String id : List.of("npc", "Diagnostics", "diagnostics-extra", "permissions")) {
            ModuleContextImpl context = new ModuleContextImpl(plugin, manager, descriptor(id));
            assertFalse(context.serverFileChanges().isPresent(), id);
            assertNotNull(context.serverFiles(), id);
            assertFalse(context.serverFiles() instanceof ServerFileChanges, id);
        }

        ModuleContextImpl diagnostics = new ModuleContextImpl(plugin, manager, descriptor("diagnostics"));
        assertTrue(diagnostics.serverFileChanges().isPresent());
        assertInstanceOf(ServerFileChanges.class, diagnostics.serverFileChanges().get());
    }

    private static String relative(Path root, Path file) {
        return root.relativize(file).toString().replace(File.separatorChar, '/');
    }

    private static ModuleDescriptor descriptor(String id) {
        return new ModuleDescriptor(
            id, id, "1.0.0", "example.Module", 1,
            List.of(), List.of(), List.of(), List.of(), List.of(),
            "paper-1.21.4", List.of("1.21.4"), true);
    }
}
