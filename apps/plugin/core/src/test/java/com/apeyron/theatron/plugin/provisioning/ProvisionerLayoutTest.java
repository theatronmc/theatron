package com.apeyron.theatron.plugin.provisioning;

import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.nio.file.Files;
import java.util.List;
import com.apeyron.theatron.plugin.link.Frames;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;

final class ProvisionerLayoutTest {
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    @Test
    void providerFilenamesCannotCollideWithTheatronModuleFilenames() {
        assertEquals("theatron-provider-npc.jar", Provisioner.managedFileName("Citizens"));
        assertEquals("theatron-provider-dynmap.jar", Provisioner.managedFileName("Dynmap"));
    }

    @Test
    void modulesUseTheKernelOwnedModuleAndRestartStagingDirectories() {
        assertEquals("theatron-npc.jar", Provisioner.moduleFileName("npc"));
        assertEquals("theatron-content.jar", Provisioner.moduleFileName("content"));
        assertEquals(Path.of("plugins/Theatron/modules/theatron-content.jar"),
            Provisioner.modulePath(Path.of("plugins/Theatron"), "content"));
        assertEquals(Path.of("plugins/Theatron/module-updates/theatron-content.jar"),
            Provisioner.stagedModulePath(Path.of("plugins/Theatron"), "content"));
    }

    @Test
    void completePlanQuarantinesOnlyTheatronManagedProvidersOutsideDesiredSet() throws Exception {
        var directory = Files.createTempDirectory("theatron-provider-reconciliation");
        var plugins = directory.resolve("plugins");
        var updates = directory.resolve("updates");
        Files.createDirectories(plugins);
        Files.createDirectories(updates);
        var wanted = plugins.resolve("theatron-provider-npc.jar");
        var obsolete = plugins.resolve("theatron-provider-dynmap.jar");
        var obsoleteStaged = updates.resolve("theatron-provider-dynmap.jar");
        var operatorOwned = plugins.resolve("Vault-1.7.jar");
        Files.writeString(wanted, "wanted");
        Files.writeString(obsolete, "obsolete");
        Files.writeString(obsoleteStaged, "obsolete-next");
        Files.writeString(operatorOwned, "operator");
        var transaction = new Provisioner.FileTransaction(directory);

        var notes = Provisioner.reconcileManagedProviders(
            plugins,
            updates,
            directory.resolve("provider-quarantine"),
            List.of("Citizens"),
            java.util.Set.of("Citizens", "Dynmap"),
            transaction);
        transaction.commit();
        transaction.cleanup();

        assertTrue(Files.exists(wanted));
        assertTrue(Files.exists(operatorOwned));
        assertFalse(Files.exists(obsolete));
        assertFalse(Files.exists(obsoleteStaged));
        assertEquals("obsolete", Files.readString(
            directory.resolve("provider-quarantine/theatron-provider-dynmap-installed.jar")));
        assertEquals("obsolete-next", Files.readString(
            directory.resolve("provider-quarantine/theatron-provider-dynmap-staged.jar")));
        assertEquals(List.of("provider removal: dynmap"), notes);
    }

    @Test
    void disablingPermissionsRetainsATheatronProvisionedLuckPermsJar() throws Exception {
        var directory = Files.createTempDirectory("theatron-luckperms-retention");
        var plugins = directory.resolve("plugins");
        var updates = directory.resolve("updates");
        Files.createDirectories(plugins);
        Files.createDirectories(updates);
        var luckPerms = plugins.resolve("theatron-provider-luckperms.jar");
        Files.writeString(luckPerms, "permission-data-provider");
        var transaction = new Provisioner.FileTransaction(directory);

        var notes = Provisioner.reconcileManagedProviders(
            plugins, updates, directory.resolve("provider-quarantine"), List.of(),
            java.util.Set.of("LuckPerms"), transaction);
        transaction.commit();
        transaction.cleanup();

        assertTrue(Files.exists(luckPerms));
        assertEquals(List.of(), notes);
    }

    @Test
    void aManagedLookingFilenameOutsideTheOwnershipLedgerIsNeverReconciled() throws Exception {
        var directory = Files.createTempDirectory("theatron-provider-operator-masquerade");
        var plugins = directory.resolve("plugins");
        var updates = directory.resolve("updates");
        Files.createDirectories(plugins);
        Files.createDirectories(updates);
        var operatorOwned = plugins.resolve("theatron-provider-dynmap.jar");
        Files.writeString(operatorOwned, "operator-owned");
        var transaction = new Provisioner.FileTransaction(directory);

        var notes = Provisioner.reconcileManagedProviders(
            plugins, updates, directory.resolve("provider-quarantine"), List.of(),
            java.util.Set.of(), transaction);
        transaction.commit();
        transaction.cleanup();

        assertTrue(Files.exists(operatorOwned));
        assertEquals("operator-owned", Files.readString(operatorOwned));
        assertEquals(List.of(), notes);
    }

    @Test
    void anOperatorJarReplacingOursIsRespectedEvenWhenTheLedgerStillClaimsIt() throws Exception {
        var plugins = Files.createTempDirectory("theatron-provider-operator-replacement");
        var operatorJar = plugins.resolve("LuckPerms-Bukkit-5.5.60.jar");
        Files.writeString(operatorJar, "operator-build");

        // Theatron's own jar is gone; the ledger's stale claim must not turn the operator's differing
        // build into an "outdated managed copy" that fails the install.
        assertEquals(java.util.Optional.of(operatorJar),
            Provisioner.operatorOwnedProvider(plugins, "LuckPerms", true));
        assertEquals(java.util.Optional.of(operatorJar),
            Provisioner.operatorOwnedProvider(plugins, "LuckPerms", false));
    }

    @Test
    void onlyAnOwnedManagedJarIsTheatronsToUpdate() throws Exception {
        var plugins = Files.createTempDirectory("theatron-provider-managed-ownership");
        var managed = plugins.resolve("theatron-provider-luckperms.jar");
        Files.writeString(managed, "bytes");

        assertEquals(java.util.Optional.empty(),
            Provisioner.operatorOwnedProvider(plugins, "LuckPerms", true));
        assertEquals(java.util.Optional.of(managed),
            Provisioner.operatorOwnedProvider(plugins, "LuckPerms", false));
    }

    @Test
    void aGenuinelyMissingProviderIsNotOperatorOwned() throws Exception {
        var plugins = Files.createTempDirectory("theatron-provider-missing");
        Files.writeString(plugins.resolve("Vault-1.7.jar"), "unrelated");

        assertEquals(java.util.Optional.empty(),
            Provisioner.operatorOwnedProvider(plugins, "LuckPerms", true));
    }

    @Test
    void providerOwnershipIsPersistedOnlyFromExplicitProvisioningEvidence() throws Exception {
        var directory = Files.createTempDirectory("theatron-provider-ledger");
        var plugins = directory.resolve("plugins");
        Files.createDirectories(plugins);
        Files.writeString(plugins.resolve("theatron-provider-luckperms.jar"), "managed");
        Files.writeString(plugins.resolve("Citizens.jar"), "operator");
        var state = new ManagedProviderState(directory);

        List<Frames.Dependency> dependencies = List.of(
            new Frames.Dependency("LuckPerms", "5.5.53", "provider/luckperms.jar", "a".repeat(64), true),
            new Frames.Dependency("Citizens", "2.0.37", "provider/citizens.jar", "b".repeat(64), true)
        );

        state.replace(dependencies, plugins, java.util.Set.of());

        assertFalse(state.owns("LuckPerms"));
        assertFalse(state.owns("Citizens"));

        state.replace(dependencies, plugins, java.util.Set.of("LuckPerms"));

        assertTrue(state.owns("LuckPerms"));
        assertFalse(state.owns("Citizens"));
        assertTrue(Files.readString(directory.resolve("managed-providers.json")).contains("LuckPerms"));
    }

    @Test
    void multiItemOutcomesAreReadableSemanticLists() {
        assertEquals(List.of(
            "✖ Installation did not complete",
            "  ✖ Failed artifact: module map",
            "  ✖ Failed artifact: dependency Dynmap",
            "  The previous installation remains unchanged."
        ), plain(Provisioner.failureMessages(
            List.of("module map", "dependency Dynmap"), true)));

        assertEquals(List.of(
            "✖ Downloaded modules could not be activated",
            "  ✖ Runtime failure: module map (provider unavailable)",
            "  ✖ Runtime failure: module npc (adapter failed)",
            "  Check the console and /theatron status."
        ), plain(Provisioner.runtimeFailureMessages(List.of(
            "module map (provider unavailable)", "module npc (adapter failed)"))));

        assertEquals(List.of(
            "✔ Installed 2 artifacts awaiting restart",
            "  ⚠ Staged artifact: module map 0.3.0",
            "  ⚠ Staged artifact: provider Dynmap 3.8.1",
            "  Restart the server to activate them."
        ), plain(Provisioner.restartMessages(List.of(
            "module map 0.3.0", "provider Dynmap 3.8.1"))));
    }

    private static List<String> plain(List<Component> components) {
        return components.stream().map(PLAIN::serialize).toList();
    }
}
