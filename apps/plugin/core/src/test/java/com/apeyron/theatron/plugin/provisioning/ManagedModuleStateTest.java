package com.apeyron.theatron.plugin.provisioning;

import com.apeyron.theatron.plugin.link.Frames;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class ManagedModuleStateTest {
    @Test
    void persistsOnlyTheCompleteDesiredSetAndReloadsOwnership() throws Exception {
        var directory = Files.createTempDirectory("theatron-managed-modules");
        var state = new ManagedModuleState(directory);
        var content = new Frames.ModuleRelease(
            "content", "1.2.3", 1, "plugin-module/content.jar", "a".repeat(64), 42, true);

        state.replace(List.of(content));

        var reloaded = new ManagedModuleState(directory);
        assertTrue(reloaded.owns("content"));
        assertEquals("1.2.3", reloaded.snapshot().get("content").version());

        reloaded.replace(List.of());
        assertFalse(new ManagedModuleState(directory).owns("content"));
    }

    @Test
    void fileTransactionRestoresEveryPriorFileWhenARequiredBatchFails() throws Exception {
        var directory = Files.createTempDirectory("theatron-module-transaction");
        var existing = directory.resolve("modules/theatron-content.jar");
        Files.createDirectories(existing.getParent());
        Files.writeString(existing, "old");
        var added = directory.resolve("modules/theatron-world.jar");
        var quarantined = directory.resolve("module-quarantine/theatron-legacy.jar");
        var legacy = directory.resolve("modules/theatron-legacy.jar");
        Files.writeString(legacy, "legacy");

        var transaction = new Provisioner.FileTransaction(directory);
        var replacement = transaction.part("content");
        Files.writeString(replacement, "new");
        transaction.replace(replacement, existing);
        var addition = transaction.part("world");
        Files.writeString(addition, "world");
        transaction.replace(addition, added);
        transaction.move(legacy, quarantined);

        transaction.rollback();
        transaction.cleanup();

        assertEquals("old", Files.readString(existing));
        assertFalse(Files.exists(added));
        assertTrue(Files.exists(legacy));
        assertFalse(Files.exists(quarantined));
    }

    @Test
    void transactionCanQuarantineInstalledAndStagedCopiesWithoutCollision() throws Exception {
        var directory = Files.createTempDirectory("theatron-module-removal");
        var installed = directory.resolve("modules/theatron-content.jar");
        var staged = directory.resolve("module-updates/theatron-content.jar");
        Files.createDirectories(installed.getParent());
        Files.createDirectories(staged.getParent());
        Files.writeString(installed, "active");
        Files.writeString(staged, "next");
        var installedQuarantine = directory.resolve("module-quarantine/content-installed.jar");
        var stagedQuarantine = directory.resolve("module-quarantine/content-staged.jar");

        var transaction = new Provisioner.FileTransaction(directory);
        transaction.move(installed, installedQuarantine);
        transaction.move(staged, stagedQuarantine);
        transaction.commit();
        transaction.cleanup();

        assertFalse(Files.exists(installed));
        assertFalse(Files.exists(staged));
        assertEquals("active", Files.readString(installedQuarantine));
        assertEquals("next", Files.readString(stagedQuarantine));
    }
}
