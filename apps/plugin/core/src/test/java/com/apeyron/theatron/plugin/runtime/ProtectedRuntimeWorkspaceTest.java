package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertFalse;

final class ProtectedRuntimeWorkspaceTest {

    @Test
    void deletesTheInstallationBoundDatabaseBackupAndStagingFiles(@TempDir Path root) throws Exception {
        Path runtime = root.resolve("runtime");
        Files.createDirectories(runtime.resolve("staging"));
        Files.writeString(runtime.resolve("runtime.sqlite"), "database");
        Files.writeString(runtime.resolve("runtime.sqlite.bak"), "backup");
        Files.writeString(runtime.resolve("staging/delivery.envelope.part"), "sealed");

        ProtectedRuntimeWorkspace.delete(runtime);

        assertFalse(Files.exists(runtime));
    }
}
