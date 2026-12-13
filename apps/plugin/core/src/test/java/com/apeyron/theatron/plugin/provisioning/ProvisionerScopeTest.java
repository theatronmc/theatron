package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.provider.ProviderRequirement;
import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.ServerCredential;
import com.apeyron.theatron.plugin.module.ModuleManager;
import com.apeyron.theatron.plugin.provider.ProviderResolution;
import com.apeyron.theatron.plugin.provider.ProviderRuntimeCandidate;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.plugin.java.JavaPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

final class ProvisionerScopeTest {
    private ServerMock server;
    private JavaPlugin plugin;
    private Path dataDir;
    private Path pluginsDir;
    private Provisioner provisioner;
    private long connection;
    private final List<Path> written = new ArrayList<>();

    @BeforeEach
    void mock() throws Exception {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronScope");
        dataDir = plugin.getDataFolder().toPath();
        pluginsDir = dataDir.getParent();
        Files.createDirectories(pluginsDir);
    }

    @AfterEach
    void unmock() throws Exception {
        if (provisioner != null) provisioner.shutdown();
        MockBukkit.unmock();
        for (Path path : written) Files.deleteIfExists(path);
        if (!Files.exists(dataDir)) return;
        try (var paths = Files.walk(dataDir)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }

    @Test
    void aNoticeOwnsOnlyWhatItLists() {
        var pins = new JsonObject();
        pins.add("dependencies", new JsonArray());
        var modules = new JsonObject();
        modules.add("modules", new JsonArray());
        var deployment = new JsonObject();

        assertEquals(Provisioner.Scope.PROVIDERS, Provisioner.Scope.of(pins, true));
        assertEquals(Provisioner.Scope.INCREMENTAL, Provisioner.Scope.of(deployment, true));
        assertEquals(Provisioner.Scope.COMPLETE, Provisioner.Scope.of(modules, false));
        assertEquals(Provisioner.Scope.INCREMENTAL, Provisioner.Scope.of(pins, false));
        assertEquals(Provisioner.Scope.INCREMENTAL, Provisioner.Scope.of(deployment, false));
    }

    @Test
    void aProvidersScopeOwnsTheProvidersAndNeverTouchesTheCheckoutsModules() throws Exception {
        var citizens = installedPin("Citizens", 2);
        var dynmap = installedPin("Dynmap", 3);
        new ManagedProviderState(dataDir).replace(List.of(citizens, dynmap), pluginsDir, Set.of("Citizens", "Dynmap"));
        Path moduleJar = ownedModule("npc");

        assertTrue(provision(List.of(citizens), Provisioner.Scope.PROVIDERS, List.of()));

        // The pin the checkout dropped is quarantined, and only the kept one stays owned.
        assertEquals("restart-required", provisioner.installationState());
        assertTrue(Files.exists(dataDir.resolve("provider-quarantine").resolve("theatron-provider-dynmap-installed.jar")));
        assertEquals(Set.of("Citizens"), new ManagedProviderState(dataDir).names());
        // The checkout's module is neither removed nor disowned.
        assertTrue(Files.exists(moduleJar));
        assertTrue(new ManagedModuleState(dataDir).owns("npc"));
    }

    @Test
    void aProvidersScopeLetsAnOperatorBuildTheLoadedModulesAcceptStandInForThePin() throws Exception {
        Path operatorJar = write(pluginsDir.resolve("WorldGuard-7.0.12.jar"), pluginJar("WorldGuard", "7.0.12"));
        var requirement = new ProviderRequirement("worldguard.api.v7", List.of("WorldGuard"), "WorldGuard");
        var loaded = new ModuleManager.ProviderEvidence(List.of("regions"), requirement, new ProviderRuntimeCandidate(
            "worldguard@1", "WorldGuard", List.of(), "7.0.12", true, getClass().getClassLoader(),
            ProviderProbeResult.passed(), operatorJar.toAbsolutePath().normalize()));
        var pin = new Frames.Dependency("WorldGuard", "7.0.13", "provider/worldguard.jar",
            sha256(new byte[]{7}), true, List.of("worldguard.api.v7"));

        assertTrue(provision(List.of(pin), Provisioner.Scope.PROVIDERS, List.of(loaded)));

        // Not the certified bytes, but the module accepts them: an advisory, not a failed batch.
        assertEquals("ready-with-advisories", provisioner.installationState());
        assertEquals(List.of(ProviderResolution.State.UNVERIFIED),
            provisioner.providerResolutions().stream().map(ProviderResolution::state).toList());
        assertTrue(Files.exists(operatorJar));
        assertFalse(Files.exists(pluginsDir.resolve(Provisioner.managedFileName("WorldGuard"))));
        assertEquals(Set.of(), new ManagedProviderState(dataDir).names());

        var observed = provisioner.providerHealth();
        assertTrue(sendNotice(List.of(), Provisioner.Scope.INCREMENTAL, List.of()));
        assertEquals(observed, provisioner.providerHealth());
        assertEquals("ready-with-advisories", provisioner.installationState());
        provisioner.clearConnection(connection);
        assertTrue(provisioner.providerHealth().isEmpty());
    }

    @Test
    void aCompleteScopeRetiresTheModulesAndProvidersItOmits() throws Exception {
        var citizens = installedPin("Citizens", 2);
        var dynmap = installedPin("Dynmap", 3);
        new ManagedProviderState(dataDir).replace(List.of(citizens, dynmap), pluginsDir, Set.of("Citizens", "Dynmap"));
        Path moduleJar = ownedModule("npc");

        assertTrue(provision(List.of(citizens), Provisioner.Scope.COMPLETE, List.of()));

        assertEquals("restart-required", provisioner.installationState());
        assertFalse(Files.exists(moduleJar));
        assertTrue(Files.exists(dataDir.resolve("module-quarantine").resolve("npc-installed.jar")));
        assertFalse(new ManagedModuleState(dataDir).owns("npc"));
        assertTrue(Files.exists(dataDir.resolve("provider-quarantine").resolve("theatron-provider-dynmap-installed.jar")));
        assertEquals(Set.of("Citizens"), new ManagedProviderState(dataDir).names());
    }

    private boolean provision(
        List<Frames.Dependency> dependencies,
        Provisioner.Scope scope,
        List<ModuleManager.ProviderEvidence> loaded
    ) throws Exception {
        var credential = new ServerCredential();
        credential.set("test-token");
        provisioner = new Provisioner(plugin, plugin.getComponentLogger(), () -> "https://example.invalid", credential, Optional::empty);
        connection = provisioner.beginConnection();
        return sendNotice(dependencies, scope, loaded);
    }

    private boolean sendNotice(
        List<Frames.Dependency> dependencies,
        Provisioner.Scope scope,
        List<ModuleManager.ProviderEvidence> loaded
    ) throws Exception {
        var completion = new CompletableFuture<Boolean>();
        provisioner.provisionFromLink(connection, dependencies, List.of(), scope, Set::of, Set::of,
            () -> loaded, rescan -> fail("This batch must not rescan modules"), () -> 0, Map::of, Set::of, completion::complete);
        server.getScheduler().performTicks(2);
        return completion.get(5, TimeUnit.SECONDS);
    }

    /** A provider jar Theatron installed, and the pin its bytes match. */
    private Frames.Dependency installedPin(String name, int content) throws Exception {
        write(pluginsDir.resolve(Provisioner.managedFileName(name)), new byte[]{(byte) content});
        return new Frames.Dependency(name, "1", "provider/" + name + ".jar", sha256(new byte[]{(byte) content}), true);
    }

    private Path ownedModule(String id) throws Exception {
        Path jar = write(Provisioner.modulePath(dataDir, id), new byte[]{4});
        new ManagedModuleState(dataDir).replace(List.of(
            new Frames.ModuleRelease(id, "1", 1, "plugin-module/" + id + ".jar", sha256(new byte[]{4}), 1, true)));
        return jar;
    }

    private Path write(Path path, byte[] bytes) throws Exception {
        Files.createDirectories(path.getParent());
        written.add(path);
        return Files.write(path, bytes);
    }

    private static byte[] pluginJar(String name, String version) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("plugin.yml"));
            zip.write(("name: " + name + "\nversion: " + version + "\nmain: example.Main\n").getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
