package com.apeyron.theatron.plugin.runtime;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.net.URI;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.TreeSet;
import java.util.UUID;

import com.apeyron.theatron.api.runtime.RuntimeBedrockPackManifest;
import com.apeyron.theatron.api.runtime.RuntimeResourcePackManifest;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class RuntimeStoreTest {

    @TempDir
    Path temp;

    @Test
    void createsTheVersionTwoRuntimeCatalogAndPersistsOpaqueDeployments() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            RuntimeDeployment saved = store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.STAGED));

            assertEquals("dep-1", saved.deploymentId());
            assertEquals("acquired-dep-1", saved.acquiredDeploymentId());
            assertEquals(RuntimeDeploymentStatus.STAGED, saved.status());
            assertArrayEquals(new byte[] {1, 2, 3}, saved.envelope());
            assertEquals(Optional.empty(), store.activeDeploymentId());
        }

        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            RuntimeDeployment restored = reopened.deployment("acquired-dep-1").orElseThrow();

            assertEquals("delivery-dep-1", restored.deliveryId());
            assertEquals("snapshot-dep-1", restored.runtimeSnapshotHash());
            assertArrayEquals(new byte[] {1, 2, 3}, restored.envelope());
        }
    }

    @Test
    void derivesPackMetadataOnlyThroughTheActiveDeploymentPointer() throws Exception {
        Path database = temp.resolve("runtime-presentation.db");
        RuntimePresentation oldPresentation = presentation("old", false);
        RuntimePresentation newPresentation = presentation("new", true);

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.stageDeployment(deploymentWithPresentation("old"), List.of(),
                Optional.of(oldPresentation));
            store.stageDeployment(deploymentWithPresentation("new"), List.of(),
                Optional.of(newPresentation));
            assertEquals(Optional.empty(), store.activePresentation());

            store.activate("acquired-old");
            assertEquals(oldPresentation, store.activePresentation().orElseThrow());
            store.activate("acquired-new");
            assertEquals(newPresentation, store.activePresentation().orElseThrow());
        }

        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            assertEquals(newPresentation, reopened.activePresentation().orElseThrow());
        }
    }

    @Test
    void roundTripsTheBedrockPackManifestOfTheActivePresentation() throws Exception {
        Path database = temp.resolve("runtime-bedrock-presentation.db");
        RuntimePresentation plain = presentation("bedrock", true);
        RuntimeResourcePackManifest java = plain.resourcePack().orElseThrow();
        RuntimePresentation withBedrock = new RuntimePresentation(plain.acquiredDeploymentId(),
            plain.runtimeSnapshotHash(), plain.exactTarget(), plain.presentationInputHash(),
            Optional.of(new RuntimeResourcePackManifest(java.uuid(), java.uri(), java.minecraftSha1(),
                java.artifactSha256(), java.sizeBytes(), java.required(), java.prompt(), java.packFormat(),
                java.presentationKeys(), Optional.of(new RuntimeBedrockPackManifest(
                    URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/bedrock/pack.mcpack"), "4".repeat(64), 2048,
                    UUID.fromString("00000000-0000-4000-8000-000000000002"), List.of(1, 2, 3),
                    URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/bedrock/mappings.json"), "5".repeat(64),
                    512)))));

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.stageDeployment(deploymentWithPresentation("bedrock"), List.of(), Optional.of(withBedrock));
            store.activate("acquired-bedrock");
        }
        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            assertEquals(withBedrock, reopened.activePresentation().orElseThrow());
            reopened.requirePresentationMatches(envelope(withBedrock));
        }
    }

    @Test
    void rollsBackDeploymentAndPresentationTogether() throws Exception {
        Path database = temp.resolve("runtime-transaction.db");
        try (RuntimeStore store = RuntimeStore.open(database)) {
            RuntimeDeployment deployment = deploymentWithPresentation("mismatch");
            RuntimePresentation wrong = presentation("other", true);

            assertThrows(SQLException.class,
                () -> store.stageDeployment(deployment, List.of(), Optional.of(wrong)));
            assertEquals(Optional.empty(), store.deployment("acquired-mismatch"));
            assertEquals(Optional.empty(), store.presentation("acquired-mismatch"));
        }
    }

    @Test
    void refusesCorruptedStoredPackMetadata() throws Exception {
        Path database = temp.resolve("runtime-corrupt-presentation.db");
        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.stageDeployment(deploymentWithPresentation("dep-1"), List.of(),
                Optional.of(presentation("dep-1", true)));
            store.activate("acquired-dep-1");
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement(
                 "UPDATE deployment_presentations SET resource_pack_json = '{}'")) {
            statement.executeUpdate();
        }
        try (RuntimeStore store = RuntimeStore.open(database)) {
            RuntimeStoreValidationException error = assertThrows(
                RuntimeStoreValidationException.class, store::activePresentation);
            assertEquals("stored deployment presentation is invalid", error.getMessage());
        }
    }

    @Test
    void rejectsMissingOrDriftedPresentationAgainstTheSignedEnvelope() throws Exception {
        Path database = temp.resolve("runtime-presentation-binding.db");
        RuntimePresentation expected = presentation("dep-1", true);
        VerifiedDeploymentEnvelope envelope = envelope(expected);
        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.stageDeployment(deploymentWithPresentation("dep-1"), List.of(), Optional.of(expected));
            store.requirePresentationMatches(envelope);

            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var delete = connection.prepareStatement(
                     "DELETE FROM deployment_presentations WHERE acquired_deployment_id = ?")) {
                delete.setString(1, expected.acquiredDeploymentId());
                delete.executeUpdate();
            }
            assertThrows(RuntimeStoreValidationException.class,
                () -> store.requirePresentationMatches(envelope));

            store.stageDeployment(deploymentWithPresentation("dep-1"), List.of(), Optional.of(expected));
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var update = connection.prepareStatement(
                     "UPDATE deployment_presentations SET presentation_input_hash = ? WHERE acquired_deployment_id = ?")) {
                update.setString(1, "4".repeat(64));
                update.setString(2, expected.acquiredDeploymentId());
                update.executeUpdate();
            }
            assertThrows(RuntimeStoreValidationException.class,
                () -> store.requirePresentationMatches(envelope));
        }
    }

    @Test
    void presentationLessRestageCannotRetainStaleAuthority() throws Exception {
        Path database = temp.resolve("runtime-presentation-restage.db");
        try (RuntimeStore store = RuntimeStore.open(database)) {
            RuntimeDeployment deployment = deploymentWithPresentation("dep-1");
            store.stageDeployment(deployment, List.of(), Optional.of(presentation("dep-1", true)));
            store.stageDeployment(deployment, List.of(), Optional.empty());

            assertEquals(Optional.empty(), store.presentation("acquired-dep-1"));
        }
    }

    @Test
    void corruptActivePresentationIsDisabledBeforeRuntimePublication() throws Exception {
        Path database = temp.resolve("runtime-presentation-disabled.db");
        RuntimePresentation expected = presentation("dep-1", true);
        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.stageDeployment(deploymentWithPresentation("dep-1"), List.of(), Optional.of(expected));
            store.activate("acquired-dep-1");
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
                 var delete = connection.prepareStatement(
                     "DELETE FROM deployment_presentations WHERE acquired_deployment_id = ?")) {
                delete.setString(1, expected.acquiredDeploymentId());
                delete.executeUpdate();
            }

            assertThrows(RuntimeStoreValidationException.class,
                () -> store.requirePresentationMatches(envelope(expected)));
            store.disableActiveDeployment(expected.acquiredDeploymentId());

            assertEquals(Optional.empty(), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.FAILED,
                store.deployment(expected.acquiredDeploymentId()).orElseThrow().status());
        }
    }

    @Test
    void keepsOneAtomicActiveDeploymentPointer() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("old", RuntimeDeploymentStatus.STAGED));
            store.upsertDeployment(deployment("new", RuntimeDeploymentStatus.STAGED));

            store.activate("acquired-old");
            assertEquals(Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-old").orElseThrow().status());

            store.activate("acquired-new");
            assertEquals(Optional.of("acquired-new"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, store.deployment("acquired-new").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.STAGED, store.deployment("acquired-old").orElseThrow().status());
        }
    }

    @Test
    void recoversTheOldActiveDeploymentWhenRestartingBeforeTheActiveCommit() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("old", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("new", RuntimeDeploymentStatus.STAGED));
            store.markPrepared("acquired-new");
            store.markApplying("acquired-new");
        }

        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            RuntimeRecoveryResult result = reopened.recoverAfterRestart();

            assertEquals(Optional.of("acquired-old"), result.activeDeploymentId());
            assertEquals(1, result.failedIntermediateDeployments());
            assertEquals(Optional.of("acquired-old"), reopened.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, reopened.deployment("acquired-old").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.FAILED, reopened.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void recoversTheNewActiveDeploymentWhenRestartingAfterTheActiveCommit() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("old", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("new", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-new");
        }

        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            RuntimeRecoveryResult result = reopened.recoverAfterRestart();

            assertEquals(Optional.of("acquired-new"), result.activeDeploymentId());
            assertEquals(0, result.failedIntermediateDeployments());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, reopened.deployment("acquired-new").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.STAGED, reopened.deployment("acquired-old").orElseThrow().status());
        }
    }

    @Test
    void listsOnlyExactLocalRollbackCandidatesWithoutLatestSelection() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("old", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("new", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-new");
            store.upsertDeployment(deployment("broken", RuntimeDeploymentStatus.STAGED));
            store.markFailed("acquired-broken");

            List<String> candidateIds = store.rollbackCandidates().stream()
                .map(RuntimeDeployment::acquiredDeploymentId)
                .toList();

            assertEquals(List.of("acquired-new", "acquired-old"), candidateIds);
        }
    }

    @Test
    void createsACoherentBackupAfterSuccessfulActivation() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-dep-1");

            assertEquals(true, Files.exists(store.backupFile()));
        }

        try (RuntimeStore backup = RuntimeStore.open(temp.resolve("runtime.db.bak"))) {
            assertEquals(Optional.of("acquired-dep-1"), backup.activeDeploymentId());
        }
    }

    @Test
    void restoresThePreviousPointerWhenThePostCommitBackupFails() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("old", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-old");
            store.upsertDeployment(deployment("new", RuntimeDeploymentStatus.STAGED));
            store.markPrepared("acquired-new");
            store.markApplying("acquired-new");
            Files.delete(store.backupFile());
            Files.createDirectory(store.backupFile());
            Files.write(store.backupFile().resolve("blocks-replacement"), new byte[] {1});

            SQLException failure = assertThrows(SQLException.class, () -> store.activate("acquired-new"));

            assertEquals("Runtime attivo ma backup locale non creato.", failure.getMessage());
            assertEquals(Optional.of("acquired-old"), store.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE,
                store.deployment("acquired-old").orElseThrow().status());
            assertEquals(RuntimeDeploymentStatus.APPLYING,
                store.deployment("acquired-new").orElseThrow().status());
        }
    }

    @Test
    void restoresAValidBackupWhenTheMainDatabaseIsCorrupt() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.STAGED));
            store.activate("acquired-dep-1");
        }
        corruptDatabase(database);

        try (RuntimeStore restored = RuntimeStore.open(database)) {
            assertEquals(Optional.of("acquired-dep-1"), restored.activeDeploymentId());
            assertEquals(RuntimeDeploymentStatus.ACTIVE, restored.deployment("acquired-dep-1").orElseThrow().status());
        }
    }

    @Test
    void disablesOnlyTheProtectedRuntimeWhenDatabaseAndBackupAreCorrupt() throws Exception {
        Path database = temp.resolve("runtime.db");
        Path backup = temp.resolve("runtime.db.bak");
        corruptDatabase(database);
        corruptDatabase(backup);

        SQLException error = assertThrows(SQLException.class, () -> RuntimeStore.open(database));

        assertEquals("Runtime protetto disabilitato: database locale corrotto e backup non valido.", error.getMessage());
    }

    @Test
    void refusesToTreatMissingAssetsAsAnEmptyDeployment() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.STAGED));
            store.upsertAsset(new RuntimeAsset("sha256:asset-a", 3, new byte[] {9}, Optional.of(Instant.EPOCH)));
            store.linkAsset("acquired-dep-1", "sha256:asset-a");
            store.activate("acquired-dep-1");
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var pragma = connection.createStatement();
             var delete = connection.prepareStatement("DELETE FROM assets WHERE asset_hash = ?")) {
            pragma.execute("PRAGMA foreign_keys = OFF");
            delete.setString(1, "sha256:asset-a");
            delete.executeUpdate();
        }

        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            RuntimeStoreValidationException error = assertThrows(
                RuntimeStoreValidationException.class,
                reopened::validateProtectedRuntime);

            assertEquals("Runtime protetto disabilitato: asset mancante sha256:asset-a.", error.getMessage());
        }
    }

    @Test
    void refusesToTreatCorruptAssetsAsAnEmptyDeployment() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.STAGED));
            store.upsertAsset(new RuntimeAsset("sha256:asset-a", 3, new byte[] {9}, Optional.of(Instant.EPOCH)));
            store.linkAsset("acquired-dep-1", "sha256:asset-a");
            store.activate("acquired-dep-1");
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var update = connection.prepareStatement("UPDATE assets SET envelope = ? WHERE asset_hash = ?")) {
            update.setBytes(1, new byte[0]);
            update.setString(2, "sha256:asset-a");
            update.executeUpdate();
        }

        try (RuntimeStore reopened = RuntimeStore.open(database)) {
            RuntimeStoreValidationException error = assertThrows(
                RuntimeStoreValidationException.class,
                reopened::validateProtectedRuntime);

            assertEquals("Runtime protetto disabilitato: asset corrotto sha256:asset-a.", error.getMessage());
        }
    }

    @Test
    void registersAssetsAndDeploymentLinksIdempotently() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.STAGED));
            store.upsertAsset(new RuntimeAsset(
                "sha256:asset-a", 3, new byte[] {9, 8, 7}, Optional.of(Instant.EPOCH)));

            store.linkAsset("acquired-dep-1", "sha256:asset-a");
            store.linkAsset("acquired-dep-1", "sha256:asset-a");

            assertEquals(java.util.List.of("sha256:asset-a"), store.deploymentAssets("acquired-dep-1"));
        }
    }

    @Test
    void retainsMultipleAcquisitionsOfTheSameLogicalDeployment() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            store.upsertDeployment(new RuntimeDeployment(
                "logical-deployment",
                "delivery-one",
                "acquired-one",
                "snapshot-a",
                RuntimeDeploymentStatus.STAGED,
                new byte[] {1}));
            store.upsertDeployment(new RuntimeDeployment(
                "logical-deployment",
                "delivery-two",
                "acquired-two",
                "snapshot-b",
                RuntimeDeploymentStatus.STAGED,
                new byte[] {2}));

            assertEquals("delivery-one", store.deployment("acquired-one").orElseThrow().deliveryId());
            assertEquals("delivery-two", store.deployment("acquired-two").orElseThrow().deliveryId());
        }
    }

    @Test
    void verifiesTheSQLiteSafetyPragmas() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            assertEquals("wal", store.journalMode());
            assertEquals(1, store.foreignKeysEnabled());
            assertEquals(5000, store.busyTimeoutMs());
        }
    }

    @Test
    void refusesActiveWritesOutsideTheActivePointer() throws Exception {
        Path database = temp.resolve("runtime.db");

        try (RuntimeStore store = RuntimeStore.open(database)) {
            SQLException error = assertThrows(SQLException.class,
                () -> store.upsertDeployment(deployment("dep-1", RuntimeDeploymentStatus.ACTIVE)));

            assertEquals("activate deployments through the active deployment pointer", error.getMessage());
        }
    }

    @Test
    void refusesAStoreCreatedByANewerPluginWithoutDowngradingIt() throws Exception {
        Path database = temp.resolve("runtime.db");
        try (RuntimeStore ignored = RuntimeStore.open(database)) {
            // Create the file and schema.
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.prepareStatement("""
                 UPDATE store_metadata SET value = ? WHERE key = 'schema_version'
                 """)) {
            statement.setString(1, Integer.toString(RuntimeStore.SCHEMA_VERSION + 1));
            statement.executeUpdate();
        }

        SQLException error = assertThrows(SQLException.class, () -> RuntimeStore.open(database));

        assertEquals("runtime store schema version is unsupported", error.getMessage());
    }

    @Test
    void refusesAnUnreleasedVersionOneStoreWithoutMutatingIt() throws Exception {
        Path database = temp.resolve("runtime-v1.db");
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var statement = connection.createStatement()) {
            statement.execute("""
                CREATE TABLE store_metadata (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """);
            statement.execute("""
                INSERT INTO store_metadata (key, value) VALUES ('schema_version', '1')
                """);
        }

        SQLException error = assertThrows(SQLException.class, () -> RuntimeStore.open(database));

        assertEquals("runtime store schema version is unsupported", error.getMessage());
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var metadata = connection.createStatement().executeQuery(
                 "SELECT value FROM store_metadata WHERE key = 'schema_version'")) {
            assertEquals(true, metadata.next());
            assertEquals("1", metadata.getString("value"));
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + database);
             var tables = connection.createStatement().executeQuery("""
                 SELECT 1 FROM sqlite_master
                 WHERE type = 'table' AND name = 'deployment_presentations'
                 """)) {
            assertFalse(tables.next());
        }
    }

    private static RuntimeDeployment deployment(String id, RuntimeDeploymentStatus status) {
        return new RuntimeDeployment(
            id,
            "delivery-" + id,
            "acquired-" + id,
            "snapshot-" + id,
            status,
            new byte[] {1, 2, 3});
    }

    private static RuntimePresentation presentation(String id, boolean withPack) {
        Optional<RuntimeResourcePackManifest> pack = withPack
            ? Optional.of(new RuntimeResourcePackManifest(
                UUID.fromString("00000000-0000-0000-0000-000000000001"),
                URI.create("https://theatron-assets.s3.de.io.cloud.ovh.net/resource-packs/fixture.zip"),
                "1".repeat(40), "2".repeat(64), 42, true, "Theatron", 46,
                new TreeSet<>(List.of("theatron:item/fixture")), Optional.empty()))
            : Optional.empty();
        return new RuntimePresentation(
            "acquired-" + id, "a".repeat(64), "paper-1.21.4", "3".repeat(64), pack);
    }

    private static RuntimeDeployment deploymentWithPresentation(String id) {
        return new RuntimeDeployment(
            id, "delivery-" + id, "acquired-" + id, "a".repeat(64),
            RuntimeDeploymentStatus.STAGED, new byte[] {1, 2, 3});
    }

    private static VerifiedDeploymentEnvelope envelope(RuntimePresentation presentation) {
        return new VerifiedDeploymentEnvelope(
            "runtime-snapshot", "tenant", "server", "installation",
            presentation.acquiredDeploymentId(), presentation.runtimeSnapshotHash(), 1,
            new byte[] {1}, List.of(), Optional.of(com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.verified(
                presentation.acquiredDeploymentId(), presentation.runtimeSnapshotHash(), presentation.exactTarget(),
                presentation.presentationInputHash(), presentation.resourcePack().orElse(null))));
    }

    private static void corruptDatabase(Path database) throws Exception {
        Files.createDirectories(database.getParent());
        Files.write(database, "not sqlite".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        Files.deleteIfExists(database.resolveSibling(database.getFileName() + "-wal"));
        Files.deleteIfExists(database.resolveSibling(database.getFileName() + "-shm"));
    }
}
