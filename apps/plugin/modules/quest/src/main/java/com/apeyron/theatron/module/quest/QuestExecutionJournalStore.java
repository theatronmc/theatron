package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.extensions.sdk.host.InvocationJournal;
import java.sql.Connection;
import java.sql.SQLException;

/** Uses the Story writer's connection. Completion latches remain the sole authority. */
final class QuestExecutionJournalStore {
    private QuestExecutionJournalStore() {}
    static void ensureSchema(Connection connection) throws SQLException {
        try (var statement = connection.createStatement()) {
            statement.execute("""
                CREATE TABLE IF NOT EXISTS quest_completion_executions (
                  occurrence_id TEXT PRIMARY KEY REFERENCES quest_completion_latches(occurrence_id),
                  graph_hash TEXT NOT NULL CHECK(length(graph_hash)=64))
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS quest_completion_contexts (
                  occurrence_id TEXT PRIMARY KEY REFERENCES quest_completion_executions(occurrence_id),
                  outcome TEXT NOT NULL)
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS quest_completion_steps (
                  occurrence_id TEXT NOT NULL REFERENCES quest_completion_executions(occurrence_id),
                  step_id TEXT NOT NULL CHECK(length(step_id)=64), node_id TEXT NOT NULL,
                  outcome TEXT,
                  PRIMARY KEY(occurrence_id,step_id))
                """);
        }
    }
    static InvocationJournal.Admission begin(Connection connection,
        QuestCompletionDispatcher.CommittedCompletion completion, String graphHash, String stepId, String nodeId, boolean retryableAction) throws SQLException {
        validate(graphHash, stepId);
        if (nodeId == null || !nodeId.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}")) throw new IllegalArgumentException("Invalid Quest step node");
        String occurrence = completion.occurrence().occurrenceId();
        connection.setAutoCommit(false);
        try {
            if (!claimExecution(connection, completion, graphHash)) { connection.rollback(); return InvocationJournal.Admission.Refuse.INSTANCE; }
            try (var query = connection.prepareStatement("SELECT node_id,outcome FROM quest_completion_steps WHERE occurrence_id=? AND step_id=?")) {
                query.setString(1, occurrence); query.setString(2, stepId);
                try (var row = query.executeQuery()) {
                    if (row.next()) {
                        if (!nodeId.equals(row.getString(1))) throw new SQLException("Quest step identity changed");
                        String outcome = row.getString(2);
                        InvocationJournal.Admission admission = outcome == null ? retryableAction ? InvocationJournal.Admission.Execute.INSTANCE : InvocationJournal.Admission.Refuse.INSTANCE : com.apeyron.theatron.api.flow.InvocationOutcomeCodec.decode(outcome);
                        connection.commit(); return admission;
                    }
                }
            }
            try (var insert = connection.prepareStatement("""
                INSERT INTO quest_completion_steps(occurrence_id,step_id,node_id)
                SELECT ?,?,? WHERE (SELECT COUNT(*) FROM quest_completion_steps WHERE occurrence_id=?) < 4096
                """)) {
                insert.setString(1, occurrence); insert.setString(2, stepId); insert.setString(3, nodeId); insert.setString(4, occurrence);
                if (insert.executeUpdate() != 1) { connection.rollback(); return InvocationJournal.Admission.Refuse.INSTANCE; }
            }
            connection.commit(); return InvocationJournal.Admission.Execute.INSTANCE;
        } catch (SQLException | RuntimeException error) { connection.rollback(); throw error; }
        finally { connection.setAutoCommit(true); }
    }
    static String context(Connection connection, QuestCompletionDispatcher.CommittedCompletion completion, String graphHash, String proposed) throws SQLException {
        validate(graphHash, "0".repeat(64));
        connection.setAutoCommit(false);
        try {
            if (!claimExecution(connection, completion, graphHash)) { connection.rollback(); return null; }
            String occurrence = completion.occurrence().occurrenceId();
            if (proposed != null) try (var insert = connection.prepareStatement("INSERT OR IGNORE INTO quest_completion_contexts(occurrence_id,outcome) VALUES (?,?)")) {
                insert.setString(1, occurrence); insert.setString(2, proposed); insert.executeUpdate();
            }
            try (var query = connection.prepareStatement("SELECT outcome FROM quest_completion_contexts WHERE occurrence_id=?")) {
                query.setString(1, occurrence);
                try (var row = query.executeQuery()) {
                    if (!row.next()) { connection.commit(); return null; }
                    String value = row.getString(1); connection.commit(); return value;
                }
            }
        } catch (SQLException | RuntimeException error) { connection.rollback(); throw error; }
        finally { connection.setAutoCommit(true); }
    }
    private static boolean claimExecution(Connection connection, QuestCompletionDispatcher.CommittedCompletion completion, String graphHash) throws SQLException {
        String occurrence = completion.occurrence().occurrenceId();
        try (var query = connection.prepareStatement("SELECT plan_payload FROM quest_completion_latches WHERE occurrence_id=? AND story_namespace=? AND player_id=? AND quest_key=?")) {
            query.setString(1, occurrence); query.setString(2, completion.occurrence().storyNamespace());
            query.setString(3, completion.occurrence().playerId().toString()); query.setString(4, completion.occurrence().questKey());
            try (var row = query.executeQuery()) {
                if (!row.next() || !QuestCompletionPlanCodec.decode(row.getString(1)).equals(completion.plan())) return false;
            }
        }
        try (var insert = connection.prepareStatement("INSERT OR IGNORE INTO quest_completion_executions(occurrence_id,graph_hash) VALUES (?,?)")) {
            insert.setString(1, occurrence); insert.setString(2, graphHash); insert.executeUpdate();
        }
        return matches(connection, occurrence, graphHash);
    }
    static boolean complete(Connection connection, String occurrence, String graphHash, String stepId, String outcome) throws SQLException {
        validate(graphHash, stepId);
        if (!matches(connection, occurrence, graphHash)) return false;
        try (var update = connection.prepareStatement("UPDATE quest_completion_steps SET outcome=? WHERE occurrence_id=? AND step_id=? AND outcome IS NULL")) {
            update.setString(1, outcome); update.setString(2, occurrence); update.setString(3, stepId);
            return update.executeUpdate() == 1;
        }
    }
    private static boolean matches(Connection connection, String occurrence, String graphHash) throws SQLException {
        try (var query = connection.prepareStatement("SELECT graph_hash FROM quest_completion_executions WHERE occurrence_id=?")) {
            query.setString(1, occurrence);
            try (var row = query.executeQuery()) { return row.next() && graphHash.equals(row.getString(1)); }
        }
    }
    private static void validate(String graphHash, String stepId) {
        if (graphHash == null || !graphHash.matches("[a-f0-9]{64}") || stepId == null || !stepId.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("Invalid Quest graph or step identity");
    }
}
