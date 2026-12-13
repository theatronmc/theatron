package com.apeyron.theatron.plugin.runtime;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Optional;

final class RuntimePresentationRepository {

    private final Connection connection;

    RuntimePresentationRepository(Connection connection) {
        this.connection = connection;
    }

    void upsert(RuntimeDeployment deployment, RuntimePresentation presentation) throws SQLException {
        if (!deployment.acquiredDeploymentId().equals(presentation.acquiredDeploymentId())
            || !deployment.runtimeSnapshotHash().equals(presentation.runtimeSnapshotHash())) {
            throw new SQLException("deployment presentation identity does not match staged runtime");
        }
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO deployment_presentations (
                acquired_deployment_id, runtime_snapshot_hash, exact_target,
                presentation_input_hash, resource_pack_json
            ) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(acquired_deployment_id) DO UPDATE SET
                runtime_snapshot_hash = excluded.runtime_snapshot_hash,
                exact_target = excluded.exact_target,
                presentation_input_hash = excluded.presentation_input_hash,
                resource_pack_json = excluded.resource_pack_json
            """)) {
            statement.setString(1, presentation.acquiredDeploymentId());
            statement.setString(2, presentation.runtimeSnapshotHash());
            statement.setString(3, presentation.exactTarget());
            statement.setString(4, presentation.presentationInputHash());
            statement.setString(5, RuntimePresentationCodec.encode(presentation.resourcePack()));
            statement.executeUpdate();
        }
    }

    void delete(String acquiredDeploymentId) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
            "DELETE FROM deployment_presentations WHERE acquired_deployment_id = ?")) {
            statement.setString(1, acquiredDeploymentId);
            statement.executeUpdate();
        }
    }

    Optional<RuntimePresentation> findActive() throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT p.acquired_deployment_id, p.runtime_snapshot_hash, p.exact_target,
                   p.presentation_input_hash, p.resource_pack_json
            FROM active_deployment active
            JOIN deployment_presentations p
              ON p.acquired_deployment_id = active.acquired_deployment_id
            WHERE active.singleton_id = 1
            """)) {
            try (ResultSet rows = statement.executeQuery()) {
                return rows.next() ? Optional.of(read(rows)) : Optional.empty();
            }
        }
    }

    Optional<RuntimePresentation> find(String acquiredDeploymentId) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT acquired_deployment_id, runtime_snapshot_hash, exact_target,
                   presentation_input_hash, resource_pack_json
            FROM deployment_presentations WHERE acquired_deployment_id = ?
            """)) {
            statement.setString(1, acquiredDeploymentId);
            try (ResultSet rows = statement.executeQuery()) {
                return rows.next() ? Optional.of(read(rows)) : Optional.empty();
            }
        }
    }

    private static RuntimePresentation read(ResultSet rows) throws SQLException {
        try {
            return new RuntimePresentation(
                rows.getString("acquired_deployment_id"),
                rows.getString("runtime_snapshot_hash"),
                rows.getString("exact_target"),
                rows.getString("presentation_input_hash"),
                RuntimePresentationCodec.decode(rows.getString("resource_pack_json")));
        } catch (IllegalArgumentException error) {
            throw new RuntimeStoreValidationException("stored deployment presentation is invalid", error);
        }
    }
}
