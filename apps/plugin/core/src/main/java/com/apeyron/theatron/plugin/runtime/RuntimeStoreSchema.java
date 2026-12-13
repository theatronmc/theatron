package com.apeyron.theatron.plugin.runtime;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

final class RuntimeStoreSchema {

    private RuntimeStoreSchema() {}

    static void ensureCurrent(Connection connection, int supportedVersion) throws SQLException {
        int current = currentVersion(connection);
        if (current == 0) createVersionTwo(connection, supportedVersion);
        else if (current != supportedVersion) {
            throw new SQLException("runtime store schema version is unsupported");
        }
    }

    private static int currentVersion(Connection connection) throws SQLException {
        if (!tableExists(connection, "store_metadata")) return 0;
        try (PreparedStatement statement = connection.prepareStatement(
            "SELECT value FROM store_metadata WHERE key = 'schema_version'");
             ResultSet rows = statement.executeQuery()) {
            if (!rows.next()) return 0;
            return Integer.parseInt(rows.getString("value"));
        } catch (NumberFormatException error) {
            throw new SQLException("runtime store schema version is unreadable", error);
        }
    }

    private static void createVersionTwo(Connection connection, int version) throws SQLException {
        inTransaction(connection, () -> {
            execute(connection, """
                CREATE TABLE IF NOT EXISTS store_metadata (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """);
            execute(connection, """
                CREATE TABLE IF NOT EXISTS deployments (
                    acquired_deployment_id TEXT PRIMARY KEY,
                    deployment_id TEXT NOT NULL,
                    delivery_id TEXT NOT NULL,
                    runtime_snapshot_hash TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (status IN ('staged', 'prepared', 'applying', 'active', 'failed')),
                    envelope BLOB NOT NULL,
                    received_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """);
            execute(connection, """
                CREATE TABLE IF NOT EXISTS assets (
                    asset_hash TEXT PRIMARY KEY,
                    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
                    envelope BLOB NOT NULL,
                    verified_at TEXT,
                    updated_at TEXT NOT NULL
                )
                """);
            execute(connection, """
                CREATE TABLE IF NOT EXISTS deployment_assets (
                    acquired_deployment_id TEXT NOT NULL REFERENCES deployments(acquired_deployment_id) ON DELETE CASCADE,
                    asset_hash TEXT NOT NULL REFERENCES assets(asset_hash) ON DELETE RESTRICT,
                    PRIMARY KEY (acquired_deployment_id, asset_hash)
                )
                """);
            execute(connection, """
                CREATE TABLE IF NOT EXISTS active_deployment (
                    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
                    acquired_deployment_id TEXT NOT NULL REFERENCES deployments(acquired_deployment_id) ON DELETE RESTRICT,
                    activated_at TEXT NOT NULL
                )
                """);
            createPresentationTable(connection);
            writeVersion(connection, version);
        });
    }

    private static void createPresentationTable(Connection connection) throws SQLException {
        execute(connection, """
            CREATE TABLE IF NOT EXISTS deployment_presentations (
                acquired_deployment_id TEXT PRIMARY KEY
                    REFERENCES deployments(acquired_deployment_id) ON DELETE CASCADE,
                runtime_snapshot_hash TEXT NOT NULL,
                exact_target TEXT NOT NULL,
                presentation_input_hash TEXT NOT NULL,
                resource_pack_json TEXT NOT NULL
            )
            """);
    }

    private static void writeVersion(Connection connection, int version) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO store_metadata (key, value) VALUES ('schema_version', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """)) {
            statement.setString(1, Integer.toString(version));
            statement.executeUpdate();
        }
    }

    private static boolean tableExists(Connection connection, String name) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")) {
            statement.setString(1, name);
            try (ResultSet rows = statement.executeQuery()) {
                return rows.next();
            }
        }
    }

    private static void execute(Connection connection, String sql) throws SQLException {
        try (var statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private static void inTransaction(Connection connection, SqlTask task) throws SQLException {
        connection.setAutoCommit(false);
        try {
            task.run();
            connection.commit();
        } catch (SQLException error) {
            connection.rollback();
            throw error;
        } finally {
            connection.setAutoCommit(true);
        }
    }

    @FunctionalInterface
    private interface SqlTask {
        void run() throws SQLException;
    }
}
