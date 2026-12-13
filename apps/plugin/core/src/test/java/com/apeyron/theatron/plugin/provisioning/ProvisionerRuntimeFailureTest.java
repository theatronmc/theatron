package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.plugin.link.ServerCredential;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.plugin.java.JavaPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Incident 2026-10-17: a disabled Citizens failed `npc`, and `gesture` with it, turning the whole
 * installation `failed`; the extension installer re-provisioned the unchanged lock every 30 s and
 * each rescan announced the same failure again.
 */
final class ProvisionerRuntimeFailureTest {
    private ServerMock server;
    private JavaPlugin plugin;
    private Path dataDir;
    private Provisioner provisioner;
    private PlayerMock admin;
    private long connection;

    @BeforeEach
    void mock() throws Exception {
        server = MockBukkit.mock();
        plugin = MockBukkit.createMockPlugin("TheatronRuntimeFailure");
        dataDir = plugin.getDataFolder().toPath();
        Files.createDirectories(dataDir.getParent());
        admin = server.addPlayer();
        admin.addAttachment(plugin, "theatron.admin", true);
        var credential = new ServerCredential();
        credential.set("test-token");
        provisioner = new Provisioner(plugin, plugin.getComponentLogger(), () -> "https://example.invalid", credential, Optional::empty);
    }

    @AfterEach
    void unmock() throws Exception {
        provisioner.shutdown();
        MockBukkit.unmock();
        if (!Files.exists(dataDir)) return;
        try (var paths = Files.walk(dataDir)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }

    @Test
    void aProviderScopedModuleFailureDegradesTheInstallationInsteadOfFailingIt() throws Exception {
        var failures = Map.of(
            "npc", "ProviderCompatibilityException: provider citizens.api.v2 is incompatible: the detected provider is disabled",
            "gesture", "missing or cyclic module dependencies: [npc, content]");

        assertTrue(validate(failures, Set.of("npc", "gesture")));

        assertTrue(deployment());
        assertEquals("degraded", provisioner.installationState());
        assertEquals(List.of(), provisioner.lastFailures());
        List<String> received = drain();
        assertTrue(received.stream().anyMatch(line -> line.contains("Theatron is ready")));
        // Provider diagnostics never reach chat (ADR-0086); /theatron status names the modules.
        assertTrue(received.stream().noneMatch(line -> line.contains("npc")));
        assertTrue(received.stream().noneMatch(line -> line.contains("could not be activated")));
    }

    @Test
    void aDeploymentCannotEraseTheCurrentConnectionsFailure() throws Exception {
        assertFalse(validate(Map.of("quest", "boom"), Set.of()));
        var failures = provisioner.lastFailures();
        assertFalse(deployment());
        assertEquals("failed", provisioner.installationState());
        assertEquals(failures, provisioner.lastFailures());

        connection = provisioner.beginConnection();
        assertTrue(deployment());
        assertEquals("ready", provisioner.installationState());
        assertTrue(provisioner.lastFailures().isEmpty());
    }

    private boolean deployment() {
        var completion = new CompletableFuture<Boolean>();
        provisioner.provisionFromLink(connection, List.of(), List.of(), Provisioner.Scope.INCREMENTAL,
            Set::of, Set::of, List::of, rescan -> fail("Unexpected rescan"), () -> 0, Map::of, Set::of,
            completion::complete);
        return completion.getNow(null);
    }

    @Test
    void anUnchangedRuntimeFailureIsAnnouncedOnceAndAgainOnlyWhenItChanges() throws Exception {
        assertFalse(validate(Map.of("quest", "boom"), Set.of()));
        assertEquals("failed", provisioner.installationState());
        assertEquals(1, announcements(drain()));

        assertFalse(validate(Map.of("quest", "boom"), Set.of()));
        assertEquals("failed", provisioner.installationState());
        assertEquals(0, announcements(drain()));

        assertFalse(validate(Map.of("quest", "boom", "rules", "bang"), Set.of()));
        assertEquals(1, announcements(drain()));
    }

    @Test
    void anUnchangedDegradedOutcomeIsAnnouncedOnce() throws Exception {
        assertTrue(validate(Map.of("npc", "disabled"), Set.of("npc")));
        assertFalse(drain().isEmpty());

        assertTrue(validate(Map.of("npc", "disabled"), Set.of("npc")));
        assertEquals(List.of(), drain());
    }

    /** One catalog notice that changes nothing on disk, so it ends in the post-rescan validation. */
    private boolean validate(Map<String, String> moduleFailures, Set<String> providerScoped) throws Exception {
        var completion = new CompletableFuture<Boolean>();
        connection = provisioner.beginConnection();
        provisioner.provisionFromLink(connection, List.of(), List.of(), Provisioner.Scope.COMPLETE,
            Set::of, Set::of, List::of, Runnable::run, () -> 3, () -> moduleFailures, () -> providerScoped,
            completion::complete);
        for (int i = 0; i < 40 && !completion.isDone(); i++) {
            server.getScheduler().performTicks(1);
            Thread.sleep(5);
        }
        boolean ready = completion.get(5, TimeUnit.SECONDS);
        server.getScheduler().performTicks(2); // admin notices hop to the main thread
        return ready;
    }

    private List<String> drain() {
        List<String> lines = new ArrayList<>();
        Component next;
        while ((next = admin.nextComponentMessage()) != null) {
            lines.add(PlainTextComponentSerializer.plainText().serialize(next));
        }
        return lines;
    }

    private static long announcements(List<String> lines) {
        return lines.stream().filter(line -> line.contains("Downloaded modules could not be activated")).count();
    }
}
