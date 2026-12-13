package com.apeyron.theatron.plugin.runtime;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

/**
 * Kernel-owned SQLite catalog for protected deployments.
 *
 * <p>The store deliberately persists only opaque sealed bytes and technical status. It is not a
 * world-state database, and it must never contain decrypted Runtime Snapshot JSON.
 *
 * <p>Every method performs blocking filesystem or SQLite I/O. Call it from the runtime-store
 * executor, never from Paper's main thread.
 */
public final class RuntimeStore implements AutoCloseable {

    public static final int SCHEMA_VERSION = 2;

    private final Path backupFile;
    private final Connection connection;
    private final Clock clock;
    private final RuntimePresentationRepository presentations;

    private RuntimeStore(Path databaseFile, Connection connection, Clock clock) throws SQLException {
        this.backupFile = backupPath(databaseFile);
        this.connection = connection;
        this.clock = clock;
        configureConnection(connection);
        RuntimeStoreSchema.ensureCurrent(connection, SCHEMA_VERSION);
        this.presentations = new RuntimePresentationRepository(connection);
    }

    public static RuntimeStore open(Path databaseFile) throws SQLException, IOException {
        return open(databaseFile, Clock.systemUTC());
    }

    static RuntimeStore open(Path databaseFile, Clock clock) throws SQLException, IOException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        Path parent = databaseFile.getParent();
        if (parent != null) Files.createDirectories(parent);
        try {
            return connect(databaseFile, clock);
        } catch (SQLException primaryError) {
            Path backup = backupPath(databaseFile);
            if (!Files.exists(backup)) throw primaryError;
            restoreBackup(databaseFile, backup, clock, primaryError);
            return connect(databaseFile, clock);
        }
    }

    public RuntimeDeployment upsertDeployment(RuntimeDeployment deployment) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        if (deployment.status() == RuntimeDeploymentStatus.ACTIVE) {
            throw new SQLException("activate deployments through the active deployment pointer");
        }
        String now = now();
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO deployments (
                deployment_id, delivery_id, acquired_deployment_id, runtime_snapshot_hash,
                status, envelope, received_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(acquired_deployment_id) DO UPDATE SET
                delivery_id = excluded.delivery_id,
                deployment_id = excluded.deployment_id,
                runtime_snapshot_hash = excluded.runtime_snapshot_hash,
                status = excluded.status,
                envelope = excluded.envelope,
                updated_at = excluded.updated_at
            """)) {
            statement.setString(1, deployment.deploymentId());
            statement.setString(2, deployment.deliveryId());
            statement.setString(3, deployment.acquiredDeploymentId());
            statement.setString(4, deployment.runtimeSnapshotHash());
            statement.setString(5, deployment.status().wireName());
            statement.setBytes(6, deployment.envelope());
            statement.setString(7, now);
            statement.setString(8, now);
            statement.executeUpdate();
        }
        return requireDeployment(deployment.acquiredDeploymentId());
    }

    public void stageDeployment(RuntimeDeployment deployment, List<RuntimeAsset> assets) throws SQLException {
        stageDeployment(deployment, assets, Optional.empty());
    }

    public void stageDeployment(
        RuntimeDeployment deployment,
        List<RuntimeAsset> assets,
        Optional<RuntimePresentation> presentation
    ) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        if (deployment.status() != RuntimeDeploymentStatus.STAGED) {
            throw new SQLException("only staged deployments can be staged into the runtime store");
        }
        connection.setAutoCommit(false);
        try {
            upsertDeployment(deployment);
            for (RuntimeAsset asset : assets) {
                upsertAsset(asset);
                linkAsset(deployment.acquiredDeploymentId(), asset.assetHash());
            }
            if (presentation.isPresent()) presentations.upsert(deployment, presentation.get());
            else presentations.delete(deployment.acquiredDeploymentId());
            connection.commit();
        } catch (SQLException e) {
            connection.rollback();
            throw e;
        } finally {
            connection.setAutoCommit(true);
        }
    }

    public Optional<RuntimePresentation> activePresentation() throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        return presentations.findActive();
    }

    public Optional<RuntimePresentation> presentation(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        return presentations.find(acquiredDeploymentId);
    }

    public void requirePresentationMatches(VerifiedDeploymentEnvelope envelope) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        Optional<RuntimePresentation> expected = envelope.materializationContext()
            .filter(context -> !"local".equals(context.exactTarget()))
            .map(RuntimePresentation::from);
        Optional<RuntimePresentation> stored = presentations.find(envelope.acquiredDeploymentId());
        if (!stored.equals(expected)) {
            throw new RuntimeStoreValidationException(
                "stored deployment presentation does not match the signed envelope");
        }
    }

    public void markPrepared(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        transitionStatus(acquiredDeploymentId, RuntimeDeploymentStatus.STAGED, RuntimeDeploymentStatus.PREPARED);
    }

    public void markApplying(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        transitionStatus(acquiredDeploymentId, RuntimeDeploymentStatus.PREPARED, RuntimeDeploymentStatus.APPLYING);
    }

    void deferApplying(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        transitionStatus(acquiredDeploymentId, RuntimeDeploymentStatus.APPLYING, RuntimeDeploymentStatus.STAGED);
    }

    public void markFailed(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        RuntimeDeployment existing = requireDeployment(acquiredDeploymentId);
        if (existing.status() == RuntimeDeploymentStatus.ACTIVE) {
            throw new SQLException("active deployment cannot be marked failed");
        }
        markStatus(acquiredDeploymentId, RuntimeDeploymentStatus.FAILED);
    }

    public Optional<RuntimeDeployment> deployment(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT deployment_id, delivery_id, acquired_deployment_id, runtime_snapshot_hash, status, envelope
            FROM deployments
            WHERE acquired_deployment_id = ?
            """)) {
            statement.setString(1, acquiredDeploymentId);
            try (ResultSet rows = statement.executeQuery()) {
                if (!rows.next()) return Optional.empty();
                return Optional.of(readDeployment(rows));
            }
        }
    }

    public void upsertAsset(RuntimeAsset asset) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        String now = now();
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO assets (asset_hash, size_bytes, envelope, verified_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(asset_hash) DO UPDATE SET
                size_bytes = excluded.size_bytes,
                envelope = excluded.envelope,
                verified_at = excluded.verified_at,
                updated_at = excluded.updated_at
            """)) {
            statement.setString(1, asset.assetHash());
            statement.setLong(2, asset.sizeBytes());
            statement.setBytes(3, asset.envelope());
            statement.setString(4, asset.verifiedAt().map(Instant::toString).orElse(null));
            statement.setString(5, now);
            statement.executeUpdate();
        }
    }

    public void linkAsset(String acquiredDeploymentId, String assetHash) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT OR IGNORE INTO deployment_assets (acquired_deployment_id, asset_hash)
            VALUES (?, ?)
            """)) {
            statement.setString(1, acquiredDeploymentId);
            statement.setString(2, assetHash);
            statement.executeUpdate();
        }
    }

    public List<String> deploymentAssets(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT asset_hash
            FROM deployment_assets
            WHERE acquired_deployment_id = ?
            ORDER BY asset_hash ASC
            """)) {
            statement.setString(1, acquiredDeploymentId);
            try (ResultSet rows = statement.executeQuery()) {
                List<String> hashes = new ArrayList<>();
                while (rows.next()) hashes.add(rows.getString("asset_hash"));
                return List.copyOf(hashes);
            }
        }
    }

    public RuntimeRecoveryResult recoverAfterRestart() throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        connection.setAutoCommit(false);
        try {
            Optional<String> activeId = activeDeploymentId();
            int failedIntermediate;
            if (activeId.isPresent()) {
                markStatus(activeId.get(), RuntimeDeploymentStatus.ACTIVE);
                markNonActiveDeployments(RuntimeDeploymentStatus.ACTIVE, RuntimeDeploymentStatus.STAGED, activeId.get());
                failedIntermediate = markIntermediateDeploymentsFailed(activeId.get());
            } else {
                markAllDeployments(RuntimeDeploymentStatus.ACTIVE, RuntimeDeploymentStatus.STAGED);
                failedIntermediate = markIntermediateDeploymentsFailed(null);
            }
            connection.commit();
            return new RuntimeRecoveryResult(activeId, failedIntermediate);
        } catch (SQLException e) {
            connection.rollback();
            throw e;
        } finally {
            connection.setAutoCommit(true);
        }
    }

    public List<RuntimeDeployment> rollbackCandidates() throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT deployment_id, delivery_id, acquired_deployment_id, runtime_snapshot_hash, status, envelope
            FROM deployments
            WHERE status IN (?, ?)
            ORDER BY status ASC, acquired_deployment_id ASC
            """)) {
            statement.setString(1, RuntimeDeploymentStatus.ACTIVE.wireName());
            statement.setString(2, RuntimeDeploymentStatus.STAGED.wireName());
            try (ResultSet rows = statement.executeQuery()) {
                List<RuntimeDeployment> deployments = new ArrayList<>();
                while (rows.next()) deployments.add(readDeployment(rows));
                return List.copyOf(deployments);
            }
        }
    }

    public void activate(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        Optional<String> previousActive = activeDeploymentId();
        activatePointer(acquiredDeploymentId);
        try {
            backupNow();
        } catch (SQLException backupFailure) {
            try {
                restorePreviousActivation(acquiredDeploymentId, previousActive);
            } catch (SQLException revertFailure) {
                backupFailure.addSuppressed(revertFailure);
            }
            throw backupFailure;
        }
    }

    void activatePointer(String acquiredDeploymentId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        requireDeployment(acquiredDeploymentId);
        connection.setAutoCommit(false);
        try {
            try (PreparedStatement statement = connection.prepareStatement("""
                UPDATE deployments
                SET status = ?, updated_at = ?
                WHERE status = ? AND acquired_deployment_id <> ?
                """)) {
                statement.setString(1, RuntimeDeploymentStatus.STAGED.wireName());
                statement.setString(2, now());
                statement.setString(3, RuntimeDeploymentStatus.ACTIVE.wireName());
                statement.setString(4, acquiredDeploymentId);
                statement.executeUpdate();
            }
            try (PreparedStatement statement = connection.prepareStatement("""
                INSERT INTO active_deployment (singleton_id, acquired_deployment_id, activated_at)
                VALUES (1, ?, ?)
                ON CONFLICT(singleton_id) DO UPDATE SET
                    acquired_deployment_id = excluded.acquired_deployment_id,
                    activated_at = excluded.activated_at
                """)) {
                statement.setString(1, acquiredDeploymentId);
                statement.setString(2, now());
                statement.executeUpdate();
            }
            markStatus(acquiredDeploymentId, RuntimeDeploymentStatus.ACTIVE);
            connection.commit();
        } catch (SQLException e) {
            connection.rollback();
            throw e;
        } finally {
            connection.setAutoCommit(true);
        }
    }

    void refreshBackup() throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        backupNow();
    }

    public Optional<String> activeDeploymentId() throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT acquired_deployment_id
            FROM active_deployment
            WHERE singleton_id = 1
            """)) {
            try (ResultSet rows = statement.executeQuery()) {
                return rows.next() ? Optional.of(rows.getString("acquired_deployment_id")) : Optional.empty();
            }
        }
    }

    public void validateProtectedRuntime() throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        Optional<String> activeId = activeDeploymentId();
        if (activeId.isEmpty()) return;
        RuntimeDeployment active = requireDeployment(activeId.get());
        if (active.envelope().length == 0) {
            throw new RuntimeStoreValidationException("Runtime protetto disabilitato: envelope deployment corrotto.");
        }
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT da.asset_hash, a.envelope
            FROM deployment_assets da
            LEFT JOIN assets a ON a.asset_hash = da.asset_hash
            WHERE da.acquired_deployment_id = ?
            ORDER BY da.asset_hash ASC
            """)) {
            statement.setString(1, activeId.get());
            try (ResultSet rows = statement.executeQuery()) {
                while (rows.next()) {
                    String assetHash = rows.getString("asset_hash");
                    byte[] envelope = rows.getBytes("envelope");
                    if (envelope == null) {
                        throw new RuntimeStoreValidationException(
                            "Runtime protetto disabilitato: asset mancante " + assetHash + ".");
                    }
                    if (envelope.length == 0) {
                        throw new RuntimeStoreValidationException(
                            "Runtime protetto disabilitato: asset corrotto " + assetHash + ".");
                    }
                }
            }
        }
    }

    public Path backupFile() {
        return backupFile;
    }

    String journalMode() throws SQLException {
        try (var statement = connection.createStatement();
             ResultSet rows = statement.executeQuery("PRAGMA journal_mode")) {
            return rows.next() ? rows.getString(1) : "";
        }
    }

    int foreignKeysEnabled() throws SQLException {
        try (var statement = connection.createStatement();
             ResultSet rows = statement.executeQuery("PRAGMA foreign_keys")) {
            return rows.next() ? rows.getInt(1) : 0;
        }
    }

    int busyTimeoutMs() throws SQLException {
        try (var statement = connection.createStatement();
             ResultSet rows = statement.executeQuery("PRAGMA busy_timeout")) {
            return rows.next() ? rows.getInt(1) : 0;
        }
    }

    @Override
    public void close() throws SQLException {
        connection.close();
    }

    private void backupNow() throws SQLException {
        Path tempBackup = backupFile.resolveSibling(backupFile.getFileName() + ".tmp");
        try {
            Files.deleteIfExists(tempBackup);
            Path parent = tempBackup.getParent();
            if (parent != null) Files.createDirectories(parent);
            execute("VACUUM INTO '" + sqlitePath(tempBackup) + "'");
            Files.move(tempBackup, backupFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            throw new SQLException("Runtime attivo ma backup locale non creato.", e);
        } finally {
            try {
                Files.deleteIfExists(tempBackup);
            } catch (IOException ignored) {
                // A later activation can overwrite the temporary backup.
            }
        }
    }

    void restorePreviousActivation(String candidateId, Optional<String> previousActive) throws SQLException {
        connection.setAutoCommit(false);
        try {
            markStatus(candidateId, RuntimeDeploymentStatus.APPLYING);
            if (previousActive.isPresent()) {
                String previousId = previousActive.get();
                markStatus(previousId, RuntimeDeploymentStatus.ACTIVE);
                try (PreparedStatement statement = connection.prepareStatement("""
                    INSERT INTO active_deployment (singleton_id, acquired_deployment_id, activated_at)
                    VALUES (1, ?, ?)
                    ON CONFLICT(singleton_id) DO UPDATE SET
                        acquired_deployment_id = excluded.acquired_deployment_id,
                        activated_at = excluded.activated_at
                    """)) {
                    statement.setString(1, previousId);
                    statement.setString(2, now());
                    statement.executeUpdate();
                }
            } else {
                try (PreparedStatement statement = connection.prepareStatement(
                    "DELETE FROM active_deployment WHERE singleton_id = 1")) {
                    statement.executeUpdate();
                }
            }
            connection.commit();
        } catch (SQLException failure) {
            connection.rollback();
            throw failure;
        } finally {
            connection.setAutoCommit(true);
        }
        backupNow();
    }

    void disableActiveDeployment(String candidateId) throws SQLException {
        RuntimeThreadGuards.assertNotMainThread("SQLite");
        if (activeDeploymentId().filter(candidateId::equals).isEmpty()) return;
        connection.setAutoCommit(false);
        try {
            try (PreparedStatement statement = connection.prepareStatement(
                "DELETE FROM active_deployment WHERE singleton_id = 1 AND acquired_deployment_id = ?")) {
                statement.setString(1, candidateId);
                statement.executeUpdate();
            }
            markStatus(candidateId, RuntimeDeploymentStatus.FAILED);
            connection.commit();
        } catch (SQLException failure) {
            connection.rollback();
            throw failure;
        } finally {
            connection.setAutoCommit(true);
        }
        try {
            backupNow();
        } catch (SQLException backupFailure) {
            try {
                Files.deleteIfExists(backupFile);
            } catch (IOException invalidationFailure) {
                backupFailure.addSuppressed(invalidationFailure);
            }
            throw backupFailure;
        }
    }

    private RuntimeDeployment requireDeployment(String acquiredDeploymentId) throws SQLException {
        return deployment(acquiredDeploymentId)
            .orElseThrow(() -> new SQLException("deployment is not in the runtime store"));
    }

    private void markStatus(String acquiredDeploymentId, RuntimeDeploymentStatus status) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            UPDATE deployments
            SET status = ?, updated_at = ?
            WHERE acquired_deployment_id = ?
            """)) {
            statement.setString(1, status.wireName());
            statement.setString(2, now());
            statement.setString(3, acquiredDeploymentId);
            statement.executeUpdate();
        }
    }

    private void markAllDeployments(RuntimeDeploymentStatus from, RuntimeDeploymentStatus to) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            UPDATE deployments
            SET status = ?, updated_at = ?
            WHERE status = ?
            """)) {
            statement.setString(1, to.wireName());
            statement.setString(2, now());
            statement.setString(3, from.wireName());
            statement.executeUpdate();
        }
    }

    private void markNonActiveDeployments(
        RuntimeDeploymentStatus from,
        RuntimeDeploymentStatus to,
        String activeDeploymentId
    ) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            UPDATE deployments
            SET status = ?, updated_at = ?
            WHERE status = ? AND acquired_deployment_id <> ?
            """)) {
            statement.setString(1, to.wireName());
            statement.setString(2, now());
            statement.setString(3, from.wireName());
            statement.setString(4, activeDeploymentId);
            statement.executeUpdate();
        }
    }

    private int markIntermediateDeploymentsFailed(String activeDeploymentId) throws SQLException {
        String activeFilter = activeDeploymentId == null ? "" : " AND acquired_deployment_id <> ?";
        try (PreparedStatement statement = connection.prepareStatement("""
            UPDATE deployments
            SET status = ?, updated_at = ?
            WHERE status IN (?, ?)
            """ + activeFilter)) {
            statement.setString(1, RuntimeDeploymentStatus.FAILED.wireName());
            statement.setString(2, now());
            statement.setString(3, RuntimeDeploymentStatus.PREPARED.wireName());
            statement.setString(4, RuntimeDeploymentStatus.APPLYING.wireName());
            if (activeDeploymentId != null) statement.setString(5, activeDeploymentId);
            return statement.executeUpdate();
        }
    }

    private void transitionStatus(
        String acquiredDeploymentId,
        RuntimeDeploymentStatus from,
        RuntimeDeploymentStatus to
    ) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            UPDATE deployments
            SET status = ?, updated_at = ?
            WHERE acquired_deployment_id = ? AND status = ?
            """)) {
            statement.setString(1, to.wireName());
            statement.setString(2, now());
            statement.setString(3, acquiredDeploymentId);
            statement.setString(4, from.wireName());
            int changed = statement.executeUpdate();
            if (changed != 1) throw new SQLException("deployment is not " + from.wireName());
        }
    }

    private RuntimeDeployment readDeployment(ResultSet rows) throws SQLException {
        byte[] envelope = rows.getBytes("envelope");
        return new RuntimeDeployment(
            rows.getString("deployment_id"),
            rows.getString("delivery_id"),
            rows.getString("acquired_deployment_id"),
            rows.getString("runtime_snapshot_hash"),
            RuntimeDeploymentStatus.fromWireName(rows.getString("status")),
            envelope == null ? new byte[0] : Arrays.copyOf(envelope, envelope.length));
    }

    private void execute(String sql) throws SQLException {
        try (var statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private String now() {
        return Instant.now(clock).toString();
    }

    private static void configureConnection(Connection connection) throws SQLException {
        try (var statement = connection.createStatement()) {
            statement.execute("PRAGMA foreign_keys = ON");
            statement.execute("PRAGMA journal_mode = WAL");
            statement.execute("PRAGMA busy_timeout = 5000");
            statement.execute("PRAGMA synchronous = NORMAL");
        }
    }

    private static RuntimeStore connect(Path databaseFile, Clock clock) throws SQLException, IOException {
        Connection connection = DriverManager.getConnection("jdbc:sqlite:" + databaseFile);
        try {
            return new RuntimeStore(databaseFile, connection, clock);
        } catch (SQLException | RuntimeException e) {
            try {
                connection.close();
            } catch (SQLException ignored) {
                // The open failure is clearer than a secondary close failure.
            }
            throw e;
        }
    }

    private static void restoreBackup(
        Path databaseFile,
        Path backupFile,
        Clock clock,
        SQLException primaryError
    ) throws SQLException, IOException {
        try (RuntimeStore ignored = connect(backupFile, clock)) {
            // Opening the backup proves it is a supported runtime store before restore.
        } catch (SQLException backupError) {
            SQLException error = new SQLException(
                "Runtime protetto disabilitato: database locale corrotto e backup non valido.");
            error.addSuppressed(primaryError);
            error.addSuppressed(backupError);
            throw error;
        }
        Files.copy(backupFile, databaseFile, StandardCopyOption.REPLACE_EXISTING);
    }

    private static Path backupPath(Path databaseFile) {
        return databaseFile.resolveSibling(databaseFile.getFileName() + ".bak");
    }

    private static String sqlitePath(Path path) {
        return path.toAbsolutePath().normalize().toString().replace("'", "''");
    }
}
