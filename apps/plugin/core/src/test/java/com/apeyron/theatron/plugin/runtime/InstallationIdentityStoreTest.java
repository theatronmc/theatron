package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.AclFileAttributeView;
import java.util.EnumSet;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class InstallationIdentityStoreTest {

    @TempDir
    Path tempDir;

    @Test
    void savesAndLoadsIdentity() throws Exception {
        Path file = tempDir.resolve("nested").resolve("installation.json");
        InstallationIdentityStore store = new InstallationIdentityStore(file);
        InstallationIdentity identity = identity("server-token");

        store.save(identity);

        assertEquals(identity, store.load().orElseThrow());
    }

    @Test
    void replacesExistingIdentityWithoutLeavingTempFiles() throws Exception {
        Path file = tempDir.resolve("installation.json");
        InstallationIdentityStore store = new InstallationIdentityStore(file);

        store.save(identity("old-token"));
        store.save(identity("new-token"));

        assertEquals("new-token", store.load().orElseThrow().serverToken());
        try (var files = Files.list(tempDir)) {
            assertEquals(1, files.count());
        }
    }

    @Test
    void usesOwnerOnlyPermissionsOnPosixFilesystems() throws Exception {
        Path file = tempDir.resolve("private").resolve("installation.json");
        InstallationIdentityStore store = new InstallationIdentityStore(file);

        store.save(identity("server-token"));

        if (!Files.getFileStore(file).supportsFileAttributeView("posix")) return;
        assertEquals(
            EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE),
            Files.getPosixFilePermissions(file));
        assertTrue(Files.getPosixFilePermissions(file.getParent())
            .containsAll(EnumSet.of(
                PosixFilePermission.OWNER_READ,
                PosixFilePermission.OWNER_WRITE,
                PosixFilePermission.OWNER_EXECUTE)));
    }

    @Test
    void usesOwnerOnlyAclOnNonPosixFilesystems() throws Exception {
        Path file = tempDir.resolve("acl-private").resolve("installation.json");
        InstallationIdentityStore store = new InstallationIdentityStore(file);

        store.save(identity("server-token"));

        if (Files.getFileStore(file).supportsFileAttributeView("posix")) return;
        AclFileAttributeView acl = Files.getFileAttributeView(file, AclFileAttributeView.class);
        assertTrue(acl != null);
        var owner = Files.getOwner(file);
        assertTrue(acl.getAcl().stream().allMatch(entry ->
            entry.principal().equals(owner)));
    }

    private static InstallationIdentity identity(String token) {
        return new InstallationIdentity(
            "installation-1",
            "tenant-1",
            "server-1",
            "proof-fingerprint",
            "wrapping-fingerprint",
            token,
            "proof-private-key",
            "wrapping-private-key"
        );
    }
}
