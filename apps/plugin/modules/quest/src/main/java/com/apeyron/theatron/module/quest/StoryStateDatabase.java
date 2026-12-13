package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.story.StoryState;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.BooleanSupplier;

/** Quest-owned SQLite persistence. Every call belongs on the serialized writer. */
final class StoryStateDatabase {
    private static final int RECEIPT_RETENTION_LIMIT = 100_000;
    private static final int RECEIPT_PRUNE_INTERVAL = 1_024;
    private static final int QUARANTINE_EXPORT_LIMIT = 100_000;
    static final int RESET_ARCHIVE_RETENTION = 20;
    /**
     * Idempotency window: a reset id is answered from its stored result while it is among the 100
     * most recent resets of its namespace. An older id is executed again (the engine settles each
     * Intent once, so only a very late duplicate frame could reach that path).
     */
    static final int RESET_RECORD_RETENTION = 100;
    private final Path databaseFile;
    private final BooleanSupplier primaryThread;
    private final String runtimeSessionId = java.util.UUID.randomUUID().toString();
    private int writesSinceReceiptPrune;

    StoryStateDatabase(Path databaseFile, BooleanSupplier primaryThread) {
        this.databaseFile = databaseFile;
        this.primaryThread = primaryThread;
    }

    void verifyIntegrity() throws Exception {
        requireOffPrimaryThread();
        if (!Files.exists(databaseFile)) return;
        try (Connection connection = open(); var statement = connection.createStatement();
             ResultSet rows = statement.executeQuery("PRAGMA integrity_check")) {
            if (!rows.next() || !"ok".equalsIgnoreCase(rows.getString(1))) {
                throw new IllegalStateException("Story State SQLite integrity check failed");
            }
        }
    }

    Map<StoryStateRuntime.ValueKey, StoryStateRuntime.StoredValue> load(String namespace) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            Map<StoryStateRuntime.ValueKey, StoryStateRuntime.StoredValue> values = new LinkedHashMap<>();
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT variable_key, subject, value_type, boolean_value, integer_value,
                       decimal_value, enum_value, revision
                FROM story_values WHERE story_namespace = ?
                """)) {
                statement.setString(1, namespace);
                try (ResultSet rows = statement.executeQuery()) {
                    while (rows.next()) {
                        values.put(
                            new StoryStateRuntime.ValueKey(rows.getString("variable_key"), rows.getString("subject")),
                            new StoryStateRuntime.StoredValue(readValue(rows), rows.getLong("revision")));
                    }
                }
            }
            return Map.copyOf(values);
        }
    }

    Map<StoryStateRuntime.CompletionKey, CompletionRecord> loadCompletions(String namespace) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            Map<StoryStateRuntime.CompletionKey, CompletionRecord> result = new LinkedHashMap<>();
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT player_id, quest_key, cycle, occurrence_id, plan_id, plan_version,
                       deployment_id, plan_payload
                FROM quest_completion_latches WHERE story_namespace=?
                """)) {
                statement.setString(1, namespace);
                try (ResultSet rows = statement.executeQuery()) {
                    while (rows.next()) {
                        try {
                            java.util.UUID playerId = java.util.UUID.fromString(rows.getString("player_id"));
                            String questKey = rows.getString("quest_key");
                            int cycle = rows.getInt("cycle");
                            String occurrenceId = rows.getString("occurrence_id");
                            QuestCompletionDispatcher.CompletionOccurrence occurrence =
                                new QuestCompletionDispatcher.CompletionOccurrence(
                                    occurrenceId, namespace, playerId, questKey, cycle);
                            QuestCompletionDispatcher.CompletionPlan plan =
                                QuestCompletionPlanCodec.decode(rows.getString("plan_payload"));
                            plan.requireCompatible();
                            if (!questKey.equals(plan.questKey())
                                || !rows.getString("plan_id").equals(plan.planId())
                                || rows.getInt("plan_version") != plan.version()
                                || !rows.getString("deployment_id").equals(plan.deploymentId())) {
                                throw new IllegalArgumentException("Completion latch metadata does not match its plan");
                            }
                            QuestCompletionDispatcher.CommittedCompletion completion =
                                new QuestCompletionDispatcher.CommittedCompletion(occurrence, plan);
                            result.put(new StoryStateRuntime.CompletionKey(playerId, questKey),
                                new CompletionRecord(completion));
                        } catch (RuntimeException error) {
                            throw new SQLException("Corrupt Quest completion latch", error);
                        }
                    }
                }
            }
            return Map.copyOf(result);
        }
    }

    void evolve(String namespace, String semanticHash, Map<String, StoryVariableDefinition> definitions,
                java.util.Set<String> resetKeys) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection); connection.setAutoCommit(false);
            try {
                // Only an effect that had entered delivery crossed an unobservable crash
                // boundary. Authorized rewards are safe to resume because Bukkit has not
                // been invoked yet.
                try (PreparedStatement interruptedRewards = connection.prepareStatement("""
                    UPDATE quest_transition_receipts
                    SET outcome='ambiguous', detail='Interrupted while reward delivery was in progress',
                        updated_at=CURRENT_TIMESTAMP
                    WHERE story_namespace=? AND outcome='delivering' AND reward_key IS NOT NULL
                    """)) {
                    interruptedRewards.setString(1, namespace);
                    interruptedRewards.executeUpdate();
                }
                // Preserve the pre-reward transition contract for generic transitions.
                try (PreparedStatement interrupted = connection.prepareStatement("""
                    UPDATE quest_transition_receipts
                    SET outcome='ambiguous', detail='Interrupted before delivery outcome was durable',
                        updated_at=CURRENT_TIMESTAMP
                    WHERE story_namespace=? AND outcome='pending' AND reward_key IS NULL
                      AND delivery_policy IN ('at-most-once','operator-reconcilable')
                    """)) {
                    interrupted.setString(1, namespace);
                    interrupted.executeUpdate();
                }
                Map<String, CatalogEntry> previous = catalog(connection, namespace);
                if (semanticHash.equals(activeSemanticHash(connection, namespace))) {
                    for (StoryVariableDefinition definition : definitions.values()) {
                        CatalogEntry existing = previous.get(definition.key());
                        if (existing != null && existing.definitionHash() == null) {
                            updateDefinitionHash(connection, namespace, definition);
                        }
                    }
                    connection.commit();
                    return;
                }
                for (StoryVariableDefinition definition : definitions.values()) {
                    CatalogEntry existing = previous.get(definition.key());
                    if (existing != null && existing.removedAt() == null) {
                        boolean persistedDefinitionChanged = existing.definitionHash() == null
                            || !existing.definitionHash().equals(StoryStateRuntime.definitionHash(definition));
                        if (resetKeys.contains(definition.key())
                            || definition.evolutionPolicy() == StoryVariableDefinition.EvolutionPolicy.RESET
                                && persistedDefinitionChanged) {
                            quarantine(connection, namespace, definition.key());
                            deleteValues(connection, namespace, definition.key());
                            upsertCatalog(connection, namespace, definition, null);
                            continue;
                        }
                        if (existing.type() != definition.type() || existing.scope() != definition.scope()) {
                            throw new IllegalArgumentException(
                                "Variable " + definition.key() + " changes type or scope without reset policy");
                        }
                        validateStoredValues(connection, namespace, definition);
                        continue;
                    }
                    if (definition.evolutionPolicy() == StoryVariableDefinition.EvolutionPolicy.RENAME
                        || definition.evolutionPolicy() == StoryVariableDefinition.EvolutionPolicy.MIGRATE) {
                        CatalogEntry source = previous.get(definition.renameFromKey());
                        if (source == null || source.type() != definition.type() || source.scope() != definition.scope()) {
                            throw new IllegalArgumentException("Variable rename source is missing or incompatible: " + definition.renameFromKey());
                        }
                        // Keep the source in quarantine so an explicit reverse deployment can
                        // restore it; the live row is moved to the new semantic key below.
                        quarantine(connection, namespace, definition.renameFromKey());
                        renameValues(connection, namespace, definition.renameFromKey(), definition.key());
                        markRemoved(connection, namespace, definition.renameFromKey());
                        validateStoredValues(connection, namespace, definition);
                    } else if (definition.evolutionPolicy() == StoryVariableDefinition.EvolutionPolicy.RETAIN) {
                        CatalogEntry source = previous.get(definition.renameFromKey());
                        if (source == null || source.removedAt() != null) throw new IllegalArgumentException(
                            "Variable retain source is missing: " + definition.renameFromKey());
                    } else if (existing != null && existing.type() == definition.type() && existing.scope() == definition.scope()) {
                        restoreQuarantine(connection, namespace, definition.key());
                        validateStoredValues(connection, namespace, definition);
                    }
                    upsertCatalog(connection, namespace, definition, null);
                }
                for (CatalogEntry entry : previous.values()) if (entry.removedAt() == null && !definitions.containsKey(entry.key())
                    && definitions.values().stream().noneMatch(item -> entry.key().equals(item.renameFromKey()))) {
                    quarantine(connection, namespace, entry.key()); deleteValues(connection, namespace, entry.key()); markRemoved(connection, namespace, entry.key());
                }
                try (PreparedStatement statement = connection.prepareStatement("""
                    INSERT INTO story_namespaces (story_namespace, schema_version, semantic_hash)
                    VALUES (?, 1, ?) ON CONFLICT(story_namespace) DO UPDATE SET
                      schema_version=CASE WHEN story_namespaces.semantic_hash=excluded.semantic_hash
                        THEN story_namespaces.schema_version ELSE story_namespaces.schema_version + 1 END,
                      semantic_hash=excluded.semantic_hash, updated_at=CURRENT_TIMESTAMP
                    """)) { statement.setString(1, namespace); statement.setString(2, semanticHash); statement.executeUpdate(); }
                connection.commit();
            } catch (Throwable error) { connection.rollback(); throw error; }
        }
    }

    void rollbackEvolution(String namespace, String semanticHash,
                           Map<String, StoryVariableDefinition> definitions,
                           java.util.Set<String> candidateResetKeys) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection); connection.setAutoCommit(false);
            try {
                Map<String, CatalogEntry> current = catalog(connection, namespace);
                for (CatalogEntry entry : current.values()) if (entry.removedAt() == null
                    && !definitions.containsKey(entry.key())) {
                    quarantine(connection, namespace, entry.key());
                    deleteValues(connection, namespace, entry.key());
                    markRemoved(connection, namespace, entry.key());
                }
                for (StoryVariableDefinition definition : definitions.values()) {
                    CatalogEntry entry = current.get(definition.key());
                    boolean incompatibleCatalog = entry == null || entry.removedAt() != null
                        || entry.type() != definition.type() || entry.scope() != definition.scope();
                    if (incompatibleCatalog) {
                        deleteValues(connection, namespace, definition.key());
                    }
                    // RESET candidates quarantine values even when the key, type and scope
                    // stay unchanged. A later materializer may still reject that candidate,
                    // so rollback must restore those durable active-deployment values too.
                    if (incompatibleCatalog || candidateResetKeys.contains(definition.key())) {
                        restoreQuarantine(connection, namespace, definition.key());
                    }
                    upsertCatalog(connection, namespace, definition, null);
                }
                try (PreparedStatement statement = connection.prepareStatement("""
                    INSERT INTO story_namespaces (story_namespace, schema_version, semantic_hash)
                    VALUES (?, 1, ?) ON CONFLICT(story_namespace) DO UPDATE SET
                      schema_version=story_namespaces.schema_version + 1,
                      semantic_hash=excluded.semantic_hash, updated_at=CURRENT_TIMESTAMP
                    """)) {
                    statement.setString(1, namespace); statement.setString(2, semanticHash); statement.executeUpdate();
                }
                connection.commit();
            } catch (Throwable error) { connection.rollback(); throw error; }
        }
    }

    int quarantineCount(String namespace) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            try (PreparedStatement statement = connection.prepareStatement(
                "SELECT COUNT(*) FROM story_value_quarantine WHERE story_namespace=?")) {
                statement.setString(1, namespace);
                try (ResultSet row = statement.executeQuery()) { return row.next() ? row.getInt(1) : 0; }
            }
        }
    }

    RewardDiagnostics rewardDiagnostics(String namespace) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT outcome, COUNT(*) AS total FROM quest_transition_receipts
                WHERE story_namespace=? AND reward_key IS NOT NULL
                  AND outcome IN ('authorized','delivering','failed','ambiguous')
                GROUP BY outcome
                """)) {
                statement.setString(1, namespace);
                int authorized = 0;
                int delivering = 0;
                int failed = 0;
                int ambiguous = 0;
                try (ResultSet rows = statement.executeQuery()) {
                    while (rows.next()) {
                        switch (rows.getString("outcome")) {
                            case "authorized" -> authorized = rows.getInt("total");
                            case "delivering" -> delivering = rows.getInt("total");
                            case "failed" -> failed = rows.getInt("total");
                            case "ambiguous" -> ambiguous = rows.getInt("total");
                            default -> { }
                        }
                    }
                }
                java.util.List<RewardIssue> issues = new java.util.ArrayList<>();
                try (PreparedStatement details = connection.prepareStatement("""
                    SELECT story_namespace,receipt_id,player_id,quest_key,reward_key,reward_type,
                           outcome,detail,created_at,updated_at
                    FROM quest_transition_receipts
                    WHERE story_namespace=? AND reward_key IS NOT NULL
                      AND outcome IN ('authorized','delivering','failed','ambiguous')
                    ORDER BY updated_at DESC, created_at DESC, reward_order, receipt_id LIMIT 100
                    """)) {
                    details.setString(1, namespace);
                    try (ResultSet rows = details.executeQuery()) {
                        while (rows.next()) issues.add(new RewardIssue(
                            rows.getString("story_namespace"), rows.getString("receipt_id"),
                            java.util.UUID.fromString(rows.getString("player_id")), rows.getString("quest_key"),
                            rows.getString("reward_key"), rows.getString("reward_type"), rows.getString("outcome"),
                            rows.getString("detail"), rows.getString("created_at"), rows.getString("updated_at")));
                    }
                }
                return new RewardDiagnostics(authorized, delivering, failed, ambiguous,
                    java.util.List.copyOf(issues));
            }
        }
    }

    java.util.Optional<RewardReceiptDetail> rewardReceipt(String namespace, String receiptId) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT story_namespace,receipt_id,player_id,quest_key,reward_key,reward_type,
                       outcome,detail,created_at,updated_at
                FROM quest_transition_receipts
                WHERE story_namespace=? AND receipt_id=? AND reward_key IS NOT NULL
                LIMIT 1
                """)) {
                statement.setString(1, namespace);
                statement.setString(2, receiptId);
                try (ResultSet rows = statement.executeQuery()) {
                    if (!rows.next()) return java.util.Optional.empty();
                    return java.util.Optional.of(new RewardReceiptDetail(
                        rows.getString("story_namespace"), rows.getString("receipt_id"),
                        java.util.UUID.fromString(rows.getString("player_id")), rows.getString("quest_key"),
                        rows.getString("reward_key"), rows.getString("reward_type"), rows.getString("outcome"),
                        rows.getString("detail"), rows.getString("created_at"), rows.getString("updated_at")));
                }
            }
        }
    }

    int exportQuarantine(String namespace, Path destination) throws Exception {
        requireOffPrimaryThread();
        Path absolute = destination.toAbsolutePath().normalize();
        Path parent = absolute.getParent();
        if (parent == null) throw new IllegalArgumentException("Quarantine export requires a parent directory");
        Files.createDirectories(parent);
        if (Files.exists(absolute)) throw new IllegalArgumentException("Quarantine export already exists: " + absolute);
        Path temporary = Files.createTempFile(parent, ".quest-quarantine-", ".tmp");
        int count = 0;
        try (Connection connection = open()) {
            ensureSchema(connection);
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT variable_key,subject,scope,value_type,boolean_value,integer_value,
                       decimal_value,enum_value,revision,removed_at
                FROM story_value_quarantine WHERE story_namespace=?
                ORDER BY variable_key,subject LIMIT ?
                """)) {
                statement.setString(1, namespace);
                statement.setInt(2, QUARANTINE_EXPORT_LIMIT + 1);
                try (ResultSet rows = statement.executeQuery();
                     var writer = Files.newBufferedWriter(temporary, java.nio.charset.StandardCharsets.UTF_8,
                         StandardOpenOption.TRUNCATE_EXISTING)) {
                    while (rows.next()) {
                        if (++count > QUARANTINE_EXPORT_LIMIT) {
                            throw new IllegalStateException("Quarantine export exceeds " + QUARANTINE_EXPORT_LIMIT + " rows");
                        }
                        com.google.gson.JsonObject item = new com.google.gson.JsonObject();
                        item.addProperty("storyNamespace", namespace);
                        item.addProperty("variableKey", rows.getString("variable_key"));
                        item.addProperty("subject", rows.getString("subject"));
                        item.addProperty("scope", rows.getString("scope"));
                        StoryValues.Value value = readValue(rows);
                        item.addProperty("valueType", value.type().name().toLowerCase());
                        item.addProperty("value", switch (value) {
                            case StoryValues.BooleanValue entry -> Boolean.toString(entry.value());
                            case StoryValues.IntegerValue entry -> Long.toString(entry.value());
                            case StoryValues.DecimalValue entry -> entry.value();
                            case StoryValues.EnumValue entry -> entry.value();
                        });
                        item.addProperty("revision", rows.getLong("revision"));
                        item.addProperty("removedAt", rows.getString("removed_at"));
                        writer.write(item.toString());
                        writer.newLine();
                    }
                }
            }
            try {
                Files.move(temporary, absolute, StandardCopyOption.ATOMIC_MOVE);
            } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
                Files.move(temporary, absolute);
            }
            return count;
        } catch (Throwable error) {
            Files.deleteIfExists(temporary);
            throw error;
        }
    }

    int purgeQuarantine(String namespace) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            try (PreparedStatement statement = connection.prepareStatement(
                "DELETE FROM story_value_quarantine WHERE story_namespace=?")) {
                statement.setString(1, namespace);
                return statement.executeUpdate();
            }
        }
    }

    /**
     * Operator-initiated reset of live Story State (ADR-0132), in one transaction. Values go back to
     * "no stored value", mutation receipts go with them so a replayed causation id cannot restore a
     * pre-reset value, and a global reset (null key) also clears Quest completions. Removed rows are
     * archived in {@code story_state_reset_archive}, never in the evolution quarantine.
     */
    ResetResult reset(String namespace, String variableKey, String resetId) throws Exception {
        requireOffPrimaryThread();
        if (resetId == null || resetId.isBlank()) throw new IllegalArgumentException("Story State reset id is required");
        try (Connection connection = open()) {
            ensureSchema(connection);
            connection.setAutoCommit(false);
            try {
                ResetResult stored = storedReset(connection, resetId);
                if (stored != null) {
                    connection.commit();
                    return stored;
                }
                ResetError refusal = resetRefusal(connection, namespace, variableKey);
                if (refusal != null) {
                    connection.rollback();
                    return ResetResult.refused(refusal);
                }
                String keyFilter = variableKey == null ? "" : " AND variable_key=?";
                try (PreparedStatement archive = connection.prepareStatement("""
                    INSERT INTO story_state_reset_archive(reset_id,kind,story_namespace,record_key,subject,row_json)
                    SELECT ?,'value',story_namespace,variable_key,subject,json_object(
                      'booleanValue',boolean_value,'decimalValue',decimal_value,'enumValue',enum_value,
                      'integerValue',integer_value,'revision',revision,'scope',scope,'subject',subject,
                      'updatedAt',updated_at,'valueType',value_type,'variableKey',variable_key)
                    FROM story_values WHERE story_namespace=?""" + keyFilter)) {
                    bindReset(archive, resetId, namespace, variableKey);
                    archive.executeUpdate();
                }
                int clearedValues;
                try (PreparedStatement delete = connection.prepareStatement(
                    "DELETE FROM story_values WHERE story_namespace=?" + keyFilter)) {
                    bindReset(delete, null, namespace, variableKey);
                    clearedValues = delete.executeUpdate();
                }
                try (PreparedStatement delete = connection.prepareStatement(
                    "DELETE FROM story_mutations WHERE story_namespace=?" + keyFilter)) {
                    bindReset(delete, null, namespace, variableKey);
                    delete.executeUpdate();
                }
                int clearedCompletions = variableKey == null ? clearCompletions(connection, namespace, resetId) : 0;
                ResetOutcome outcome = new ResetOutcome(namespace, variableKey, clearedValues, clearedCompletions);
                try (PreparedStatement record = connection.prepareStatement("""
                    INSERT INTO story_state_resets(reset_id,story_namespace,variable_key,result_json) VALUES (?,?,?,?)
                    """)) {
                    record.setString(1, resetId);
                    record.setString(2, namespace);
                    record.setString(3, variableKey);
                    record.setString(4, outcome.toJson().toString());
                    record.executeUpdate();
                }
                try (PreparedStatement prune = connection.prepareStatement("""
                    DELETE FROM story_state_resets WHERE story_namespace=? AND reset_id NOT IN (
                      SELECT reset_id FROM story_state_resets WHERE story_namespace=? ORDER BY rowid DESC LIMIT ?)
                    """)) {
                    prune.setString(1, namespace);
                    prune.setString(2, namespace);
                    prune.setInt(3, RESET_RECORD_RETENTION);
                    prune.executeUpdate();
                }
                try (PreparedStatement prune = connection.prepareStatement("""
                    DELETE FROM story_state_reset_archive WHERE story_namespace=? AND reset_id NOT IN (
                      SELECT reset_id FROM story_state_resets WHERE story_namespace=? ORDER BY rowid DESC LIMIT ?)
                    """)) {
                    prune.setString(1, namespace);
                    prune.setString(2, namespace);
                    prune.setInt(3, RESET_ARCHIVE_RETENTION);
                    prune.executeUpdate();
                }
                connection.commit();
                return new ResetResult(outcome, null, false);
            } catch (Throwable error) {
                connection.rollback();
                throw error;
            }
        }
    }

    private static ResetResult storedReset(Connection connection, String resetId) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
            "SELECT result_json FROM story_state_resets WHERE reset_id=?")) {
            statement.setString(1, resetId);
            try (ResultSet row = statement.executeQuery()) {
                if (!row.next()) return null;
                try {
                    return new ResetResult(ResetOutcome.fromJson(row.getString(1)), null, true);
                } catch (RuntimeException error) {
                    throw new SQLException("Corrupt Story State reset record", error);
                }
            }
        }
    }

    private static ResetError resetRefusal(Connection connection, String namespace, String variableKey)
        throws SQLException {
        if (namespace == null) return ResetError.NO_ACTIVE_NAMESPACE;
        if (variableKey != null) {
            CatalogEntry entry = catalog(connection, namespace).get(variableKey);
            return entry == null || entry.removedAt() != null ? ResetError.UNKNOWN_VARIABLE : null;
        }
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT 1 FROM quest_transition_receipts WHERE story_namespace=?
              AND outcome IN ('pending','authorized','delivering','ambiguous') LIMIT 1
            """)) {
            statement.setString(1, namespace);
            try (ResultSet row = statement.executeQuery()) {
                return row.next() ? ResetError.REWARDS_IN_FLIGHT : null;
            }
        }
    }

    /** Global reset only: latches, their execution journal and terminal receipts, so Quests can complete again. */
    private static int clearCompletions(Connection connection, String namespace, String resetId) throws SQLException {
        try (PreparedStatement archive = connection.prepareStatement("""
            INSERT INTO story_state_reset_archive(reset_id,kind,story_namespace,record_key,subject,row_json)
            SELECT ?,'completion',story_namespace,quest_key,player_id,json_object(
              'completedAt',completed_at,'cycle',cycle,'deploymentId',deployment_id,'occurrenceId',occurrence_id,
              'planId',plan_id,'planPayload',plan_payload,'planVersion',plan_version,'playerId',player_id,
              'questKey',quest_key)
            FROM quest_completion_latches WHERE story_namespace=?
            """)) {
            archive.setString(1, resetId);
            archive.setString(2, namespace);
            archive.executeUpdate();
        }
        try (PreparedStatement archive = connection.prepareStatement("""
            INSERT INTO story_state_reset_archive(reset_id,kind,story_namespace,record_key,subject,row_json)
            SELECT ?,'receipt',story_namespace,transition_key,player_id,json_object(
              'attemptId',attempt_id,'completionRequested',completion_requested,'createdAt',created_at,
              'cycle',cycle,'deliveryPolicy',delivery_policy,'deploymentId',deployment_id,'detail',detail,
              'occurrenceId',occurrence_id,'outcome',outcome,'planId',plan_id,'planVersion',plan_version,
              'playerId',player_id,'questKey',quest_key,'receiptId',receipt_id,'rewardKey',reward_key,
              'rewardOrder',reward_order,'rewardPayload',reward_payload,
              'rewardPayloadVersion',reward_payload_version,'rewardType',reward_type,
              'transitionKey',transition_key,'updatedAt',updated_at)
            FROM quest_transition_receipts WHERE story_namespace=? AND outcome IN ('applied','failed')
            """)) {
            archive.setString(1, resetId);
            archive.setString(2, namespace);
            archive.executeUpdate();
        }
        // The execution journal references the latch occurrence and is keyed by the same
        // deterministic occurrence id a re-completion will reuse: it must go with the latch.
        for (String table : java.util.List.of(
            "quest_completion_steps", "quest_completion_contexts", "quest_completion_executions")) {
            try (PreparedStatement delete = connection.prepareStatement("DELETE FROM " + table
                + " WHERE occurrence_id IN (SELECT occurrence_id FROM quest_completion_latches WHERE story_namespace=?)")) {
                delete.setString(1, namespace);
                delete.executeUpdate();
            }
        }
        try (PreparedStatement delete = connection.prepareStatement(
            "DELETE FROM quest_transition_receipts WHERE story_namespace=? AND outcome IN ('applied','failed')")) {
            delete.setString(1, namespace);
            delete.executeUpdate();
        }
        try (PreparedStatement delete = connection.prepareStatement(
            "DELETE FROM quest_completion_latches WHERE story_namespace=?")) {
            delete.setString(1, namespace);
            return delete.executeUpdate();
        }
    }

    private static void bindReset(PreparedStatement statement, String resetId, String namespace, String variableKey)
        throws SQLException {
        int index = 1;
        if (resetId != null) statement.setString(index++, resetId);
        statement.setString(index++, namespace);
        if (variableKey != null) statement.setString(index, variableKey);
    }

    WriteResult mutate(String namespace, Map<String, StoryVariableDefinition> definitions,
                       StoryState.Mutation mutation) throws Exception {
        return mutate(namespace, definitions, mutation, java.util.List.of(), ignored -> java.util.List.of());
    }

    WriteResult mutate(String namespace, Map<String, StoryVariableDefinition> definitions,
                       StoryState.Mutation mutation, java.util.List<ThresholdTransition> transitions) throws Exception {
        return mutate(namespace, definitions, mutation, transitions, ignored -> java.util.List.of());
    }

    WriteResult mutate(String namespace, Map<String, StoryVariableDefinition> definitions,
                       StoryState.Mutation mutation, java.util.List<ThresholdTransition> transitions,
                       java.util.function.Function<ValueChange, java.util.List<TransitionRequest>> planner) throws Exception {
        requireOffPrimaryThread();
        StoryVariableDefinition target = definitions.get(mutation.variableKey());
        if (target == null) throw new IllegalArgumentException("Unknown Variable: " + mutation.variableKey());
        String subject = subject(target, mutation.playerId());
        String signature = signature(mutation, subject);
        try (Connection connection = open()) {
            ensureSchema(connection);
            connection.setAutoCommit(false);
            try {
                WriteResult replay = replay(connection, namespace, signature, mutation.causationId());
                if (replay != null) {
                    connection.commit();
                    return replay;
                }
                Stored current = current(connection, namespace, mutation.variableKey(), subject);
                StoryValues.Value currentValue = current == null ? target.initialValue() : current.value();
                StoryValues.Value next = target.apply(currentValue, mutation.operation(), mutation.operand());
                boolean changed = !currentValue.equals(next);
                long revision = current == null ? (changed ? 1 : 0) : current.revision() + (changed ? 1 : 0);
                if (changed) upsert(connection, namespace, target, subject, next, revision);
                receipt(connection, namespace, mutation.causationId(), signature, target, subject, next, changed, revision);
                java.util.List<ClaimedTransition> claimed = new java.util.ArrayList<>();
                java.util.List<CompletionRecord> completions = new java.util.ArrayList<>();
                java.util.List<TransitionRequest> requests = new java.util.ArrayList<>();
                if (changed) {
                    for (ThresholdTransition transition : transitions) if (next.equals(transition.expectedValue())) {
                        requests.add(new TransitionRequest(transition.transitionKey(), transition.triggerKey(), transition.deliveryPolicy()));
                    }
                    requests.addAll(planner.apply(new ValueChange(currentValue, next)));
                }
                java.util.Set<String> newlyCompletedQuests = new java.util.HashSet<>();
                for (TransitionRequest transition : requests) {
                    if (transition.completionMarker()) {
                        CompletionRecord completion = markQuestCompleted(connection, namespace, mutation.playerId(),
                            transition.questKey(), transition.completionPlan());
                        if (completion != null) {
                            newlyCompletedQuests.add(transition.questKey());
                            completions.add(completion);
                        }
                        continue;
                    }
                    if (transition.rewardKey() != null
                        && !newlyCompletedQuests.contains(transition.questKey())) continue;
                    TransitionClaim claim = claimTransition(connection, namespace, mutation.playerId(), transition);
                    if (claim.claimed()) claimed.add(new ClaimedTransition(
                        claim.receiptId(), transition.transitionKey(), transition.triggerKey(), transition.deliveryPolicy(),
                        transition.questKey(), transition.rewardKey()));
                }
                if (++writesSinceReceiptPrune >= RECEIPT_PRUNE_INTERVAL) {
                    pruneReceipts(connection, namespace);
                    writesSinceReceiptPrune = 0;
                }
                connection.commit();
                return new WriteResult(subject, next, changed, false, revision,
                    java.util.List.copyOf(claimed), java.util.List.copyOf(completions));
            } catch (Throwable error) {
                connection.rollback();
                throw error;
            }
        }
    }

    private static CompletionRecord markQuestCompleted(
        Connection connection, String namespace, java.util.UUID playerId, String questKey,
        QuestCompletionDispatcher.CompletionPlan plan
    ) throws SQLException {
        if (plan == null) throw new SQLException("Completion plan is missing for Quest latch");
        try {
            plan.requireCompatible();
        } catch (RuntimeException error) {
            throw new SQLException("Completion plan version is unsupported", error);
        }
        QuestCompletionDispatcher.CompletionOccurrence occurrence;
        try {
            if (!questKey.equals(plan.questKey())) {
                throw new IllegalArgumentException("Completion plan does not belong to its Quest latch");
            }
            occurrence = QuestCompletionDispatcher.CompletionOccurrence.of(namespace, playerId, questKey, 0);
        } catch (RuntimeException error) {
            throw new SQLException("Completion latch identity is invalid", error);
        }
        String serializedPlan;
        try {
            serializedPlan = QuestCompletionPlanCodec.encode(plan);
        } catch (RuntimeException error) {
            throw new SQLException("Completion plan cannot be durably serialized", error);
        }
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT OR IGNORE INTO quest_completion_latches
              (story_namespace,player_id,quest_key,cycle,occurrence_id,plan_id,plan_version,
               deployment_id,plan_payload) VALUES (?,?,?,?,?,?,?,?,?)
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, playerId.toString());
            statement.setString(3, questKey);
            statement.setInt(4, occurrence.cycle());
            statement.setString(5, occurrence.occurrenceId());
            statement.setString(6, plan.planId());
            statement.setInt(7, plan.version());
            statement.setString(8, plan.deploymentId());
            statement.setString(9, serializedPlan);
            if (statement.executeUpdate() != 1) return null;
            try {
                return new CompletionRecord(new QuestCompletionDispatcher.CommittedCompletion(occurrence, plan));
            } catch (RuntimeException error) {
                throw new SQLException("Completion latch payload is invalid", error);
            }
        }
    }

    TransitionClaim claimTransition(String namespace, java.util.UUID playerId, String transitionKey) throws Exception {
        return claimTransition(namespace, playerId, transitionKey, DeliveryPolicy.OPERATOR_RECONCILABLE);
    }

    TransitionClaim claimTransition(String namespace, java.util.UUID playerId, String transitionKey,
                                    DeliveryPolicy policy) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            return claimTransition(connection, namespace, playerId, transitionKey, policy);
        }
    }

    private TransitionClaim claimTransition(Connection connection, String namespace,
                                            java.util.UUID playerId, String transitionKey,
                                            DeliveryPolicy policy) throws SQLException {
        return claimTransition(connection, namespace, playerId,
            new TransitionRequest(transitionKey, transitionKey, policy,
                null, null, null, 0, 0, null, null, false, null));
    }

    private TransitionClaim claimTransition(Connection connection, String namespace,
                                            java.util.UUID playerId, TransitionRequest request) throws SQLException {
        String receiptId = java.util.UUID.nameUUIDFromBytes(
            (namespace + "\u001f" + playerId + "\u001f" + request.transitionKey())
                .getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT OR IGNORE INTO quest_transition_receipts
              (receipt_id, story_namespace, player_id, transition_key, delivery_policy, attempt_id, outcome,
               quest_key, cycle, reward_key, reward_type, reward_order,
               reward_payload_version, reward_payload, occurrence_id, plan_id, plan_version, deployment_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """)) {
            statement.setString(1, receiptId); statement.setString(2, namespace);
            statement.setString(3, playerId.toString()); statement.setString(4, request.transitionKey());
            statement.setString(5, policyName(request.deliveryPolicy())); statement.setString(6, runtimeSessionId);
            statement.setString(7, request.rewardKey() == null ? "pending" : "authorized");
            statement.setString(8, request.questKey()); statement.setInt(9, request.cycle());
            statement.setString(10, request.rewardKey()); statement.setString(11, request.rewardType());
            statement.setInt(12, request.rewardOrder());
            if (request.rewardPayloadVersion() == null) statement.setNull(13, Types.INTEGER);
            else statement.setInt(13, request.rewardPayloadVersion());
            statement.setString(14, request.rewardPayload());
            if (request.completionPlan() == null) {
                statement.setNull(15, Types.VARCHAR);
                statement.setNull(16, Types.VARCHAR);
                statement.setNull(17, Types.INTEGER);
                statement.setNull(18, Types.VARCHAR);
            } else {
                if (!request.questKey().equals(request.completionPlan().questKey())) {
                    throw new SQLException("Completion receipt plan does not belong to its Quest");
                }
                QuestCompletionDispatcher.CompletionOccurrence occurrence;
                try {
                    occurrence = QuestCompletionDispatcher.CompletionOccurrence.of(namespace, playerId,
                        request.questKey(), request.cycle());
                } catch (RuntimeException error) {
                    throw new SQLException("Completion receipt identity is invalid", error);
                }
                statement.setString(15, occurrence.occurrenceId());
                statement.setString(16, request.completionPlan().planId());
                statement.setInt(17, request.completionPlan().version());
                statement.setString(18, request.completionPlan().deploymentId());
            }
            if (statement.executeUpdate() == 1) return new TransitionClaim(receiptId, true);
        }
        if (request.rewardKey() == null && (request.deliveryPolicy() == DeliveryPolicy.IDEMPOTENT_RECONCILABLE
            || request.deliveryPolicy() == DeliveryPolicy.AT_LEAST_ONCE)) {
            try (PreparedStatement retry = connection.prepareStatement("""
                UPDATE quest_transition_receipts SET attempt_id=?, outcome='pending', detail=NULL,
                  updated_at=CURRENT_TIMESTAMP
                WHERE receipt_id=? AND attempt_id<>? AND outcome IN ('pending','failed')
                  AND delivery_policy IN ('idempotent-reconcilable','at-least-once')
                """)) {
                retry.setString(1, runtimeSessionId); retry.setString(2, receiptId); retry.setString(3, runtimeSessionId);
                return new TransitionClaim(receiptId, retry.executeUpdate() == 1);
            }
        }
        return new TransitionClaim(receiptId, false);
    }

    boolean markRewardDelivering(String receiptId) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open(); PreparedStatement statement = connection.prepareStatement("""
            UPDATE quest_transition_receipts SET outcome='delivering', attempt_id=?, updated_at=CURRENT_TIMESTAMP
            WHERE receipt_id=? AND reward_key IS NOT NULL AND outcome='authorized'
            """)) {
            statement.setString(1, runtimeSessionId);
            statement.setString(2, receiptId);
            return statement.executeUpdate() == 1;
        }
    }

    void reauthorizeReward(String receiptId) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open(); PreparedStatement statement = connection.prepareStatement("""
            UPDATE quest_transition_receipts SET outcome='authorized', detail=NULL, updated_at=CURRENT_TIMESTAMP
            WHERE receipt_id=? AND reward_key IS NOT NULL AND outcome='delivering'
            """)) {
            statement.setString(1, receiptId);
            statement.executeUpdate();
        }
    }

    void completeReward(String receiptId, boolean applied, String detail) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open(); PreparedStatement statement = connection.prepareStatement("""
            UPDATE quest_transition_receipts SET outcome=?, detail=?, updated_at=CURRENT_TIMESTAMP
            WHERE receipt_id=? AND reward_key IS NOT NULL AND outcome='delivering'
            """)) {
            statement.setString(1, applied ? "applied" : "failed");
            statement.setString(2, sanitizeDetail(detail));
            statement.setString(3, receiptId);
            statement.executeUpdate();
        }
    }

    void failAuthorizedReward(String receiptId, String detail) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open(); PreparedStatement statement = connection.prepareStatement("""
            UPDATE quest_transition_receipts SET outcome='failed', detail=?, updated_at=CURRENT_TIMESTAMP
            WHERE receipt_id=? AND reward_key IS NOT NULL AND outcome='authorized'
            """)) {
            statement.setString(1, sanitizeDetail(detail));
            statement.setString(2, receiptId);
            statement.executeUpdate();
        }
    }

    private static String sanitizeDetail(String detail) {
        if (detail == null) return null;
        String safe = detail.replaceAll("[\\p{Cntrl}&&[^\\t]]", " ").strip();
        return safe.length() <= 1024 ? safe : safe.substring(0, 1024);
    }

    java.util.List<AuthorizedReward> authorizedRewards(String namespace, java.util.UUID playerId, int limit) throws Exception {
        requireOffPrimaryThread();
        if (limit < 1 || limit > QuestRewardDispatcher.MAX_QUEUED_PER_PLAYER) {
            throw new IllegalArgumentException("Reward receipt page limit is out of bounds");
        }
        try (Connection connection = open()) {
            ensureSchema(connection);
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT receipt_id, quest_key, reward_key, reward_payload_version, reward_payload
                FROM quest_transition_receipts
                WHERE story_namespace=? AND player_id=? AND outcome='authorized' AND reward_key IS NOT NULL
                ORDER BY rowid LIMIT ?
                """)) {
                statement.setString(1, namespace);
                statement.setString(2, playerId.toString());
                statement.setInt(3, limit);
                java.util.List<AuthorizedReward> result = new java.util.ArrayList<>();
                try (ResultSet rows = statement.executeQuery()) {
                    while (rows.next()) result.add(new AuthorizedReward(
                        rows.getString("receipt_id"), rows.getString("quest_key"), rows.getString("reward_key"),
                        (Integer) rows.getObject("reward_payload_version"), rows.getString("reward_payload")));
                }
                return java.util.List.copyOf(result);
            }
        }
    }

    CompletionReward completionReward(String namespace, java.util.UUID playerId, String occurrenceId,
                                      String rewardKey) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            ensureSchema(connection);
            String receiptId = null;
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT receipt_id FROM quest_transition_receipts
                WHERE story_namespace=? AND player_id=? AND occurrence_id=? AND reward_key=?
                LIMIT 1
                """)) {
                statement.setString(1, namespace);
                statement.setString(2, playerId.toString());
                statement.setString(3, occurrenceId);
                statement.setString(4, rewardKey);
                try (ResultSet row = statement.executeQuery()) {
                    if (row.next()) receiptId = row.getString("receipt_id");
                }
            }
            if (receiptId == null) return null;
            try (PreparedStatement statement = connection.prepareStatement("""
                UPDATE quest_transition_receipts SET completion_requested=1, updated_at=CURRENT_TIMESTAMP
                WHERE receipt_id=? AND outcome='authorized'
                """)) {
                statement.setString(1, receiptId);
                statement.executeUpdate();
            }
            try (PreparedStatement statement = connection.prepareStatement("""
                SELECT receipt_id, quest_key, reward_key, reward_payload_version, reward_payload, outcome
                FROM quest_transition_receipts WHERE receipt_id=? LIMIT 1
                """)) {
                statement.setString(1, receiptId);
                try (ResultSet row = statement.executeQuery()) {
                    if (!row.next()) return null;
                    return new CompletionReward(
                        row.getString("receipt_id"), row.getString("quest_key"), row.getString("reward_key"),
                        (Integer) row.getObject("reward_payload_version"), row.getString("reward_payload"),
                        row.getString("outcome"));
                }
            }
        }
    }

    void completeTransition(String receiptId, boolean applied, String detail) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open(); PreparedStatement statement = connection.prepareStatement("""
            UPDATE quest_transition_receipts SET outcome=?, detail=?, updated_at=CURRENT_TIMESTAMP
            WHERE receipt_id=? AND outcome='pending'
            """)) {
            statement.setString(1, applied ? "applied" : "failed");
            statement.setString(2, detail);
            statement.setString(3, receiptId);
            statement.executeUpdate();
        }
    }

    com.apeyron.theatron.extensions.sdk.host.InvocationJournal.Admission beginCompletionStep(
        QuestCompletionDispatcher.CommittedCompletion completion, String graphHash, String stepId, String nodeId, boolean retryableAction) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            return QuestExecutionJournalStore.begin(connection, completion, graphHash, stepId, nodeId, retryableAction);
        }
    }

    boolean recordedQuestMutation(String namespace, String causationId) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open(); var query = connection.prepareStatement("SELECT 1 FROM story_mutations WHERE story_namespace=? AND causation_id=?")) {
            query.setString(1, namespace); query.setString(2, causationId);
            try (var row = query.executeQuery()) { return row.next(); }
        }
    }

    String completionContext(QuestCompletionDispatcher.CommittedCompletion completion, String graphHash, String proposed) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) { return QuestExecutionJournalStore.context(connection, completion, graphHash, proposed); }
    }

    boolean completeCompletionStep(String occurrence, String graphHash, String stepId, String outcome) throws Exception {
        requireOffPrimaryThread();
        try (Connection connection = open()) {
            return QuestExecutionJournalStore.complete(connection, occurrence, graphHash, stepId, outcome);
        }
    }

    private Connection open() throws Exception {
        Files.createDirectories(databaseFile.getParent());
        Connection connection = java.sql.DriverManager.getConnection("jdbc:sqlite:" + databaseFile);
        try (var statement = connection.createStatement()) {
            statement.execute("PRAGMA journal_mode=WAL");
            statement.execute("PRAGMA foreign_keys=ON");
            statement.execute("PRAGMA busy_timeout=5000");
        } catch (Throwable error) {
            // A corrupt file fails the first PRAGMA; a leaked handle would lock it against restore on Windows.
            try { connection.close(); } catch (SQLException suppressed) { error.addSuppressed(suppressed); }
            throw error;
        }
        return connection;
    }

    private static void ensureSchema(Connection connection) throws SQLException {
        try (var statement = connection.createStatement()) {
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_values (
                  story_namespace TEXT NOT NULL, variable_key TEXT NOT NULL, subject TEXT NOT NULL,
                  scope TEXT NOT NULL CHECK (scope IN ('player', 'server')),
                  value_type TEXT NOT NULL CHECK (value_type IN ('boolean', 'integer', 'decimal', 'enum')),
                  boolean_value INTEGER CHECK (boolean_value IN (0, 1)), integer_value INTEGER,
                  decimal_value TEXT, enum_value TEXT, revision INTEGER NOT NULL CHECK (revision > 0),
                  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  PRIMARY KEY (story_namespace, variable_key, subject),
                  CHECK ((value_type = 'boolean' AND boolean_value IS NOT NULL AND integer_value IS NULL AND decimal_value IS NULL AND enum_value IS NULL)
                    OR (value_type = 'integer' AND boolean_value IS NULL AND integer_value IS NOT NULL AND decimal_value IS NULL AND enum_value IS NULL)
                    OR (value_type = 'decimal' AND boolean_value IS NULL AND integer_value IS NULL AND decimal_value IS NOT NULL AND enum_value IS NULL)
                    OR (value_type = 'enum' AND boolean_value IS NULL AND integer_value IS NULL AND decimal_value IS NULL AND enum_value IS NOT NULL))
                )
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_mutations (
                  story_namespace TEXT NOT NULL, causation_id TEXT NOT NULL, signature TEXT NOT NULL,
                  variable_key TEXT NOT NULL, subject TEXT NOT NULL, value_type TEXT NOT NULL,
                  boolean_value INTEGER, integer_value INTEGER, decimal_value TEXT, enum_value TEXT,
                  changed INTEGER NOT NULL CHECK (changed IN (0, 1)), revision INTEGER NOT NULL,
                  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  PRIMARY KEY (story_namespace, causation_id)
                )
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS quest_transition_receipts (
                  receipt_id TEXT PRIMARY KEY, story_namespace TEXT NOT NULL, player_id TEXT NOT NULL,
                  transition_key TEXT NOT NULL,
                  delivery_policy TEXT NOT NULL DEFAULT 'operator-reconcilable'
                    CHECK (delivery_policy IN ('idempotent-reconcilable','at-most-once','at-least-once','operator-reconcilable')),
                  attempt_id TEXT NOT NULL,
                  outcome TEXT NOT NULL CHECK (outcome IN ('pending','authorized','delivering','applied','failed','ambiguous')),
                  quest_key TEXT, cycle INTEGER NOT NULL DEFAULT 0, reward_key TEXT, reward_type TEXT,
                  reward_order INTEGER NOT NULL DEFAULT 0, reward_payload_version INTEGER, reward_payload TEXT,
                  occurrence_id TEXT, plan_id TEXT, plan_version INTEGER, deployment_id TEXT,
                  completion_requested INTEGER NOT NULL DEFAULT 0 CHECK (completion_requested IN (0, 1)),
                  detail TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  UNIQUE (story_namespace, player_id, transition_key)
                )
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS quest_completion_latches (
                  story_namespace TEXT NOT NULL, player_id TEXT NOT NULL, quest_key TEXT NOT NULL,
                  cycle INTEGER NOT NULL CHECK (cycle = 0), occurrence_id TEXT NOT NULL,
                  plan_id TEXT NOT NULL, plan_version INTEGER NOT NULL, deployment_id TEXT NOT NULL,
                  plan_payload TEXT NOT NULL,
                  completed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  PRIMARY KEY (story_namespace,player_id,quest_key),
                  UNIQUE (occurrence_id))
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_namespaces (
                  story_namespace TEXT PRIMARY KEY, schema_version INTEGER NOT NULL,
                  semantic_hash TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_variable_catalog (
                  story_namespace TEXT NOT NULL, variable_key TEXT NOT NULL, value_type TEXT NOT NULL,
                  scope TEXT NOT NULL, definition_hash TEXT, removed_at TEXT,
                  PRIMARY KEY(story_namespace, variable_key))
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_value_quarantine (
                  story_namespace TEXT NOT NULL, variable_key TEXT NOT NULL, subject TEXT NOT NULL,
                  scope TEXT NOT NULL, value_type TEXT NOT NULL, boolean_value INTEGER, integer_value INTEGER,
                  decimal_value TEXT, enum_value TEXT, revision INTEGER NOT NULL, removed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  PRIMARY KEY(story_namespace, variable_key, subject))
                """);
            // Operator resets (ADR-0132). Deliberately separate from story_value_quarantine, which
            // publication rollback and key re-addition restore automatically.
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_state_resets (
                  reset_id TEXT PRIMARY KEY, story_namespace TEXT NOT NULL, variable_key TEXT,
                  result_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)
                """);
            statement.execute("""
                CREATE TABLE IF NOT EXISTS story_state_reset_archive (
                  reset_id TEXT NOT NULL,
                  kind TEXT NOT NULL CHECK (kind IN ('value','completion','receipt')),
                  story_namespace TEXT NOT NULL, record_key TEXT NOT NULL, subject TEXT NOT NULL,
                  row_json TEXT NOT NULL, archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                  PRIMARY KEY (reset_id, kind, story_namespace, record_key, subject))
                """);
            requireColumns(connection, "quest_transition_receipts", java.util.Set.of(
                "receipt_id", "story_namespace", "player_id", "transition_key", "delivery_policy",
                "attempt_id", "outcome", "quest_key", "cycle", "reward_key", "reward_type", "reward_order",
                "reward_payload_version", "reward_payload", "occurrence_id", "plan_id", "plan_version",
                "deployment_id", "completion_requested", "detail", "created_at", "updated_at"));
            requireColumns(connection, "quest_completion_latches", java.util.Set.of(
                "story_namespace", "player_id", "quest_key", "cycle", "occurrence_id", "plan_id",
                "plan_version", "deployment_id", "plan_payload", "completed_at"));
            QuestExecutionJournalStore.ensureSchema(connection);
        }
    }

    private static void requireColumns(Connection connection, String table, java.util.Set<String> expected)
        throws SQLException {
        java.util.Set<String> actual = new java.util.HashSet<>();
        try (PreparedStatement statement = connection.prepareStatement("PRAGMA table_info('" + table + "')");
             ResultSet rows = statement.executeQuery()) {
            while (rows.next()) actual.add(rows.getString("name"));
        }
        if (!actual.containsAll(expected)) {
            java.util.Set<String> missing = new java.util.HashSet<>(expected);
            missing.removeAll(actual);
            throw new SQLException("Story State schema is incompatible for " + table + ": missing " + missing);
        }
    }

    private static WriteResult replay(Connection connection, String namespace, String signature, String causationId)
        throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT signature, subject, value_type, boolean_value, integer_value, decimal_value, enum_value, changed, revision
            FROM story_mutations WHERE story_namespace = ? AND causation_id = ?
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, causationId);
            try (ResultSet row = statement.executeQuery()) {
                if (!row.next()) return null;
                if (!signature.equals(row.getString("signature"))) {
                    throw new IllegalArgumentException("Causation id was already used for another Story mutation");
                }
                return new WriteResult(row.getString("subject"), readValue(row), row.getInt("changed") == 1,
                    true, row.getLong("revision"), java.util.List.of(), java.util.List.of());
            }
        }
    }

    private static Stored current(Connection connection, String namespace, String key, String subject) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT value_type, boolean_value, integer_value, decimal_value, enum_value, revision
            FROM story_values WHERE story_namespace = ? AND variable_key = ? AND subject = ?
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, key);
            statement.setString(3, subject);
            try (ResultSet row = statement.executeQuery()) {
                return row.next() ? new Stored(readValue(row), row.getLong("revision")) : null;
            }
        }
    }

    private static void upsert(Connection connection, String namespace, StoryVariableDefinition definition,
                               String subject, StoryValues.Value value, long revision) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO story_values (story_namespace, variable_key, subject, scope, value_type,
              boolean_value, integer_value, decimal_value, enum_value, revision)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (story_namespace, variable_key, subject) DO UPDATE SET
              scope=excluded.scope, value_type=excluded.value_type, boolean_value=excluded.boolean_value,
              integer_value=excluded.integer_value, decimal_value=excluded.decimal_value,
              enum_value=excluded.enum_value, revision=excluded.revision, updated_at=CURRENT_TIMESTAMP
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, definition.key());
            statement.setString(3, subject);
            statement.setString(4, definition.scope().name().toLowerCase());
            bindValue(statement, 5, value);
            statement.setLong(10, revision);
            statement.executeUpdate();
        }
    }

    private static void receipt(Connection connection, String namespace, String causationId, String signature,
                                StoryVariableDefinition definition, String subject, StoryValues.Value value,
                                boolean changed, long revision) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO story_mutations (story_namespace, causation_id, signature, variable_key, subject,
              value_type, boolean_value, integer_value, decimal_value, enum_value, changed, revision)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, causationId);
            statement.setString(3, signature);
            statement.setString(4, definition.key());
            statement.setString(5, subject);
            bindValue(statement, 6, value);
            statement.setInt(11, changed ? 1 : 0);
            statement.setLong(12, revision);
            statement.executeUpdate();
        }
    }

    private static void bindValue(PreparedStatement statement, int typeIndex, StoryValues.Value value) throws SQLException {
        statement.setString(typeIndex, value.type().name().toLowerCase());
        for (int index = typeIndex + 1; index <= typeIndex + 4; index++) statement.setNull(index, Types.NULL);
        switch (value) {
            case StoryValues.BooleanValue item -> statement.setInt(typeIndex + 1, item.value() ? 1 : 0);
            case StoryValues.IntegerValue item -> statement.setLong(typeIndex + 2, item.value());
            case StoryValues.DecimalValue item -> statement.setString(typeIndex + 3, item.value());
            case StoryValues.EnumValue item -> statement.setString(typeIndex + 4, item.value());
        }
    }

    private static StoryValues.Value readValue(ResultSet row) throws SQLException {
        return switch (row.getString("value_type")) {
            case "boolean" -> new StoryValues.BooleanValue(row.getInt("boolean_value") == 1);
            case "integer" -> new StoryValues.IntegerValue(row.getLong("integer_value"));
            case "decimal" -> new StoryValues.DecimalValue(row.getString("decimal_value"));
            case "enum" -> new StoryValues.EnumValue(row.getString("enum_value"));
            default -> throw new SQLException("Unknown persisted Story value type");
        };
    }

    private static String subject(StoryVariableDefinition definition, java.util.UUID playerId) {
        return definition.scope() == StoryValues.Scope.SERVER ? "server" : playerId.toString();
    }

    private static String signature(StoryState.Mutation mutation, String subject) {
        String operand = mutation.operand() == null ? "" : mutation.operand().type() + ":" + switch (mutation.operand()) {
            case StoryValues.BooleanValue value -> Boolean.toString(value.value());
            case StoryValues.IntegerValue value -> Long.toString(value.value());
            case StoryValues.DecimalValue value -> value.value();
            case StoryValues.EnumValue value -> value.value();
        };
        return mutation.variableKey() + "\u001f" + subject + "\u001f" + mutation.operation()
            + "\u001f" + operand;
    }

    static void pruneReceipts(Connection connection, String namespace) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            DELETE FROM story_mutations WHERE story_namespace = ? AND rowid IN (
              SELECT rowid FROM story_mutations WHERE story_namespace = ? AND causation_id NOT LIKE 'quest-completion:%'
              ORDER BY rowid DESC LIMIT -1 OFFSET ?)
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, namespace);
            statement.setInt(3, RECEIPT_RETENTION_LIMIT);
            statement.executeUpdate();
        }
    }

    private static Map<String, CatalogEntry> catalog(Connection connection, String namespace) throws SQLException {
        Map<String, CatalogEntry> result = new LinkedHashMap<>();
        try (PreparedStatement statement = connection.prepareStatement(
            "SELECT variable_key,value_type,scope,removed_at,definition_hash FROM story_variable_catalog WHERE story_namespace=?")) {
            statement.setString(1, namespace); try (ResultSet rows = statement.executeQuery()) { while (rows.next()) result.put(rows.getString(1), new CatalogEntry(
                rows.getString(1), StoryValues.ValueType.valueOf(rows.getString(2).toUpperCase()),
                StoryValues.Scope.valueOf(rows.getString(3).toUpperCase()), rows.getString(4), rows.getString(5))); }
        } return result;
    }
    private static String activeSemanticHash(Connection connection, String namespace) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
            "SELECT semantic_hash FROM story_namespaces WHERE story_namespace=?")) {
            statement.setString(1, namespace);
            try (ResultSet row = statement.executeQuery()) {
                return row.next() ? row.getString(1) : null;
            }
        }
    }
    private static void upsertCatalog(Connection connection, String namespace, StoryVariableDefinition definition, String removedAt) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT INTO story_variable_catalog(story_namespace,variable_key,value_type,scope,definition_hash,removed_at)
            VALUES(?,?,?,?,?,?) ON CONFLICT(story_namespace,variable_key) DO UPDATE SET
              value_type=excluded.value_type,scope=excluded.scope,definition_hash=excluded.definition_hash,
              removed_at=excluded.removed_at
            """)) { statement.setString(1,namespace); statement.setString(2,definition.key()); statement.setString(3,definition.type().name().toLowerCase()); statement.setString(4,definition.scope().name().toLowerCase()); statement.setString(5,StoryStateRuntime.definitionHash(definition)); statement.setString(6,removedAt); statement.executeUpdate(); }
    }
    private static void updateDefinitionHash(Connection connection, String namespace,
                                             StoryVariableDefinition definition) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(
            "UPDATE story_variable_catalog SET definition_hash=? WHERE story_namespace=? AND variable_key=?")) {
            statement.setString(1, StoryStateRuntime.definitionHash(definition));
            statement.setString(2, namespace);
            statement.setString(3, definition.key());
            statement.executeUpdate();
        }
    }
    private static void quarantine(Connection connection, String namespace, String key) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT OR REPLACE INTO story_value_quarantine(story_namespace,variable_key,subject,scope,value_type,boolean_value,integer_value,decimal_value,enum_value,revision)
            SELECT story_namespace,variable_key,subject,scope,value_type,boolean_value,integer_value,decimal_value,enum_value,revision FROM story_values
            WHERE story_namespace=? AND variable_key=?
            """)) { statement.setString(1,namespace); statement.setString(2,key); statement.executeUpdate(); }
    }
    private static void deleteValues(Connection connection, String namespace, String key) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("DELETE FROM story_values WHERE story_namespace=? AND variable_key=?")) { statement.setString(1,namespace); statement.setString(2,key); statement.executeUpdate(); }
    }
    private static void markRemoved(Connection connection, String namespace, String key) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("UPDATE story_variable_catalog SET removed_at=CURRENT_TIMESTAMP WHERE story_namespace=? AND variable_key=?")) { statement.setString(1,namespace); statement.setString(2,key); statement.executeUpdate(); }
    }
    private static void renameValues(Connection connection, String namespace, String from, String to) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("UPDATE story_values SET variable_key=? WHERE story_namespace=? AND variable_key=?")) { statement.setString(1,to); statement.setString(2,namespace); statement.setString(3,from); statement.executeUpdate(); }
    }
    private static void restoreQuarantine(Connection connection, String namespace, String key) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            INSERT OR IGNORE INTO story_values(story_namespace,variable_key,subject,scope,value_type,boolean_value,integer_value,decimal_value,enum_value,revision)
            SELECT story_namespace,variable_key,subject,scope,value_type,boolean_value,integer_value,decimal_value,enum_value,revision FROM story_value_quarantine
            WHERE story_namespace=? AND variable_key=?
            """)) { statement.setString(1,namespace); statement.setString(2,key); statement.executeUpdate(); }
        try (PreparedStatement statement = connection.prepareStatement("DELETE FROM story_value_quarantine WHERE story_namespace=? AND variable_key=?")) { statement.setString(1,namespace); statement.setString(2,key); statement.executeUpdate(); }
    }

    private static void validateStoredValues(
        Connection connection,
        String namespace,
        StoryVariableDefinition definition
    ) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
            SELECT value_type,boolean_value,integer_value,decimal_value,enum_value
            FROM story_values WHERE story_namespace=? AND variable_key=?
            """)) {
            statement.setString(1, namespace);
            statement.setString(2, definition.key());
            try (ResultSet rows = statement.executeQuery()) {
                while (rows.next()) definition.normalizeAndValidate(readValue(rows));
            }
        }
    }

    private void requireOffPrimaryThread() {
        if (primaryThread.getAsBoolean()) {
            throw new IllegalStateException("Story State persistence is forbidden on the Minecraft main thread");
        }
    }

    private record Stored(StoryValues.Value value, long revision) {}
    private record CatalogEntry(String key, StoryValues.ValueType type, StoryValues.Scope scope,
                                String removedAt, String definitionHash) {}
    record WriteResult(String subject, StoryValues.Value value, boolean changed, boolean replayed, long revision,
                       java.util.List<ClaimedTransition> claimedTransitions,
                       java.util.List<CompletionRecord> completions) {}
    private static String policyName(DeliveryPolicy policy) {
        return switch (policy) {
            case IDEMPOTENT_RECONCILABLE -> "idempotent-reconcilable";
            case AT_MOST_ONCE -> "at-most-once";
            case AT_LEAST_ONCE -> "at-least-once";
            case OPERATOR_RECONCILABLE -> "operator-reconcilable";
        };
    }
    enum DeliveryPolicy { IDEMPOTENT_RECONCILABLE, AT_MOST_ONCE, AT_LEAST_ONCE, OPERATOR_RECONCILABLE }
    record ThresholdTransition(StoryValues.Value expectedValue, String transitionKey, String triggerKey,
                               DeliveryPolicy deliveryPolicy) {}
    record ValueChange(StoryValues.Value before, StoryValues.Value after) {}
    record TransitionRequest(String transitionKey, String triggerKey, DeliveryPolicy deliveryPolicy,
                             String questKey, String rewardKey, String rewardType, int rewardOrder, int cycle,
                             Integer rewardPayloadVersion, String rewardPayload, boolean completionMarker,
                             QuestCompletionDispatcher.CompletionPlan completionPlan) {
        TransitionRequest(String transitionKey, String triggerKey, DeliveryPolicy deliveryPolicy) {
            this(transitionKey, triggerKey, deliveryPolicy, null, null, null, 0, 0,
                null, null, false, null);
        }
        static TransitionRequest completion(String questKey, QuestCompletionDispatcher.CompletionPlan plan) {
            return new TransitionRequest(questKey + "\u001f0", questKey, DeliveryPolicy.AT_MOST_ONCE,
                questKey, null, null, 0, 0, null, null, true, plan);
        }
        static TransitionRequest reward(QuestReward reward, String questKey,
                                        QuestCompletionDispatcher.CompletionPlan plan, int rewardOrder) {
            String transitionKey = questKey + "\u001f0\u001f" + reward.key();
            String rewardType = reward instanceof QuestReward.Item ? "item" : "experience";
            return new TransitionRequest(transitionKey, reward.key(), DeliveryPolicy.AT_MOST_ONCE,
                questKey, reward.key(), rewardType, rewardOrder, 0,
                QuestReward.PAYLOAD_VERSION, reward.serializedPayload(), false, plan);
        }
    }
    record ClaimedTransition(String receiptId, String transitionKey, String triggerKey,
                             DeliveryPolicy deliveryPolicy, String questKey, String rewardKey) {}
    record AuthorizedReward(String receiptId, String questKey, String rewardKey,
                            Integer payloadVersion, String payload) {}
    record CompletionReward(String receiptId, String questKey, String rewardKey,
                            Integer payloadVersion, String payload, String outcome) {}
    record RewardIssue(String storyNamespace, String receiptId, java.util.UUID playerId, String questKey,
                       String rewardKey, String rewardType, String outcome, String detail,
                       String createdAt, String updatedAt) {}
    record RewardDiagnostics(int authorized, int delivering, int failed, int ambiguous,
                             java.util.List<RewardIssue> issues) {}
    record RewardReceiptDetail(String storyNamespace, String receiptId, java.util.UUID playerId, String questKey,
                               String rewardKey, String rewardType, String outcome, String detail,
                               String createdAt, String updatedAt) {}
    record TransitionClaim(String receiptId, boolean claimed) {}
    enum ResetError {
        NO_ACTIVE_NAMESPACE("no_active_namespace"), UNKNOWN_VARIABLE("unknown_variable"),
        REWARDS_IN_FLIGHT("rewards_in_flight"), STORY_STATE_UNAVAILABLE("story_state_unavailable"),
        FAILED("failed");
        private final String wire;
        ResetError(String wire) { this.wire = wire; }
        String wire() { return wire; }
    }
    record ResetOutcome(String storyNamespace, String variableKey, int clearedValues, int clearedCompletions) {
        com.google.gson.JsonObject toJson() {
            com.google.gson.JsonObject json = new com.google.gson.JsonObject();
            json.addProperty("storyNamespace", storyNamespace);
            if (variableKey == null) json.add("variableKey", com.google.gson.JsonNull.INSTANCE);
            else json.addProperty("variableKey", variableKey);
            json.addProperty("clearedValues", clearedValues);
            json.addProperty("clearedCompletions", clearedCompletions);
            return json;
        }
        static ResetOutcome fromJson(String raw) {
            com.google.gson.JsonObject json = com.google.gson.JsonParser.parseString(raw).getAsJsonObject();
            var key = json.get("variableKey");
            return new ResetOutcome(json.get("storyNamespace").getAsString(),
                key == null || key.isJsonNull() ? null : key.getAsString(),
                json.get("clearedValues").getAsInt(), json.get("clearedCompletions").getAsInt());
        }
    }
    /** Exactly one of {@code outcome} and {@code error}; {@code replayed} marks a repeated reset id. */
    record ResetResult(ResetOutcome outcome, ResetError error, boolean replayed) {
        static ResetResult refused(ResetError error) { return new ResetResult(null, error, false); }
    }
    record CompletionRecord(QuestCompletionDispatcher.CommittedCompletion completion) {}
}
