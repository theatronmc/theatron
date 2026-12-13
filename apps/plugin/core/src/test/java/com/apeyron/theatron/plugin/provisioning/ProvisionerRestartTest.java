package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.ServerCredential;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

final class ProvisionerRestartTest {
    @Test
    void matchingDiskBytesCannotClearRestartRequiredInTheSameProcess() throws Exception {
        var server = MockBukkit.mock();
        var plugin = MockBukkit.createMockPlugin("Theatron");
        var credential = new ServerCredential();
        credential.set("test-token");
        var provider = new Frames.Dependency("Citizens", "test", "provider/citizens.jar",
            HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(new byte[]{2})), true);
        var installed = plugin.getDataFolder().getParentFile().toPath().resolve(Provisioner.managedFileName("Citizens"));
        var staged = server.getUpdateFolderFile().toPath().resolve(installed.getFileName());
        Files.createDirectories(installed.getParent());
        Files.createDirectories(staged.getParent());
        Files.write(installed, new byte[]{1});
        Files.write(staged, new byte[]{2});
        new ManagedProviderState(plugin.getDataFolder().toPath()).replace(List.of(provider), installed.getParent(), Set.of(provider.name()));
        var first = new Provisioner(plugin, plugin.getComponentLogger(), () -> "https://example.invalid", credential, Optional::empty);
        Provisioner restarted = null;
        try {
            var completion = provision(first, provider);
            server.getScheduler().performTicks(2);
            assertTrue(completion.get(5, TimeUnit.SECONDS));
            assertEquals("restart-required", first.installationState());
            Files.write(installed, new byte[]{2});
            completion = provision(first, provider);
            server.getScheduler().performTicks(2);
            assertTrue(completion.get(5, TimeUnit.SECONDS));
            assertEquals("restart-required", first.installationState());
            restarted = new Provisioner(plugin, plugin.getComponentLogger(), () -> "https://example.invalid", credential, Optional::empty);
            completion = provision(restarted, provider);
            server.getScheduler().performTicks(2);
            assertTrue(completion.get(5, TimeUnit.SECONDS));
            assertEquals("ready", restarted.installationState());
        } finally {
            first.shutdown();
            if (restarted != null) restarted.shutdown();
            Files.deleteIfExists(staged);
            Files.deleteIfExists(installed);
            MockBukkit.unmock();
        }
    }

    private static CompletableFuture<Boolean> provision(Provisioner provisioner, Frames.Dependency provider) {
        var completion = new CompletableFuture<Boolean>();
        provisioner.provisionFromLink(provisioner.beginConnection(), List.of(provider), List.of(), Provisioner.Scope.INCREMENTAL, Set::of, Set::of, List::of,
            rescan -> fail("A restart-bound batch must not rescan"), () -> 0, Map::of, Set::of, completion::complete);
        return completion;
    }
}
