package com.apeyron.theatron.module.permissions;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

final class PermissionUserSnapshotStoreTest {
    @TempDir Path directory;

    @Test
    void keepsTheOriginalOrderedUuidSetAcrossRestartUntilAcknowledged() throws Exception {
        UUID first = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID second = UUID.fromString("00000000-0000-0000-0000-000000000002");
        String jobId = "10000000-0000-0000-0000-000000000001";
        PermissionUserSnapshotStore initial = new PermissionUserSnapshotStore(directory.toFile());
        initial.getOrCreate(jobId, List.of(second, first));

        PermissionUserSnapshotStore restarted = new PermissionUserSnapshotStore(directory.toFile());

        assertEquals(List.of(first, second), restarted.find(jobId));
        restarted.close(jobId);
        assertNull(restarted.find(jobId));
    }
}
