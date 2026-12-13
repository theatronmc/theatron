package com.apeyron.theatron.plugin.runtime;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.nio.file.attribute.AclEntry;
import java.nio.file.attribute.AclEntryPermission;
import java.nio.file.attribute.AclEntryType;
import java.nio.file.attribute.AclFileAttributeView;
import java.util.EnumSet;
import java.util.List;
import java.util.Optional;

final class PrivateJsonFile {
    private final Path file;

    PrivateJsonFile(Path file) {
        this.file = file;
    }

    Optional<String> read() throws IOException {
        return Files.exists(file)
            ? Optional.of(Files.readString(file, StandardCharsets.UTF_8))
            : Optional.empty();
    }

    boolean exists() {
        return Files.exists(file);
    }

    void write(String content) throws IOException {
        Path parent = file.getParent();
        Path directory = parent == null ? Path.of(".") : parent;
        createPrivateDirectories(directory);
        Path temp = createPrivateTempFile(directory);
        try {
            Files.writeString(temp, content, StandardCharsets.UTF_8);
            setPrivateFilePermissions(temp);
            try {
                Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (java.nio.file.AtomicMoveNotSupportedException unsupported) {
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
            }
            setPrivateFilePermissions(file);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    void delete() throws IOException {
        Files.deleteIfExists(file);
    }

    private static void createPrivateDirectories(Path directory) throws IOException {
        Files.createDirectories(directory);
        if (supportsPosix(directory)) {
            Files.setPosixFilePermissions(directory, EnumSet.of(
                PosixFilePermission.OWNER_READ,
                PosixFilePermission.OWNER_WRITE,
                PosixFilePermission.OWNER_EXECUTE));
        } else {
            setOwnerOnlyAcl(directory);
        }
    }

    private static Path createPrivateTempFile(Path directory) throws IOException {
        if (!supportsPosix(directory)) return Files.createTempFile(directory, "installation-", ".tmp");
        return Files.createTempFile(
            directory,
            "installation-",
            ".tmp",
            PosixFilePermissions.asFileAttribute(EnumSet.of(
                PosixFilePermission.OWNER_READ,
                PosixFilePermission.OWNER_WRITE)));
    }

    private static void setPrivateFilePermissions(Path path) throws IOException {
        if (supportsPosix(path)) {
            Files.setPosixFilePermissions(path, EnumSet.of(
                PosixFilePermission.OWNER_READ,
                PosixFilePermission.OWNER_WRITE));
        } else {
            setOwnerOnlyAcl(path);
        }
    }

    private static void setOwnerOnlyAcl(Path path) throws IOException {
        AclFileAttributeView view = Files.getFileAttributeView(path, AclFileAttributeView.class);
        if (view == null) {
            throw new IOException("Filesystem cannot enforce private installation-state permissions.");
        }
        AclEntry owner = AclEntry.newBuilder()
            .setType(AclEntryType.ALLOW)
            .setPrincipal(Files.getOwner(path))
            .setPermissions(EnumSet.allOf(AclEntryPermission.class))
            .build();
        view.setAcl(List.of(owner));
    }

    private static boolean supportsPosix(Path path) {
        try {
            return Files.getFileStore(path).supportsFileAttributeView("posix");
        } catch (IOException | UnsupportedOperationException error) {
            return false;
        }
    }
}
