package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.concurrent.CompletionStage;

/**
 * Narrow provider-neutral port for post-commit Quest completion dispatch.
 *
 * <p>Quest owns the truth of completion and the durable receipt boundary. A
 * provider such as Flow may consume this port to execute the already-claimed,
 * immutable plan. The module API deliberately contains no Bukkit or product
 * implementation types.</p>
 */
public interface QuestCompletionDispatcher {
    int COMPLETION_PLAN_VERSION = 1;

    Capability<QuestCompletionDispatcher> CAPABILITY =
        new Capability<>("flow:quest-completion", QuestCompletionDispatcher.class);

    CompletionStage<DispatchResult> dispatch(CommittedCompletion completion);

    enum DispatchResult { ACCEPTED, DUPLICATE, REJECTED }

    enum RecoveryClass {
        DURABLE_IDEMPOTENT("durable-idempotent"),
        DURABLE_AT_MOST_ONCE("durable-at-most-once"),
        EPHEMERAL("ephemeral");

        private final String wireValue;

        RecoveryClass(String wireValue) { this.wireValue = wireValue; }

        public String wireValue() { return wireValue; }

        public static RecoveryClass fromWire(String value) {
            for (RecoveryClass candidate : values()) {
                if (candidate.wireValue.equals(value)) return candidate;
            }
            throw new IllegalArgumentException("Unsupported Quest Action recovery class: " + value);
        }
    }

    record CommittedCompletion(CompletionOccurrence occurrence, CompletionPlan plan) {
        public CommittedCompletion {
            Objects.requireNonNull(occurrence, "occurrence");
            Objects.requireNonNull(plan, "plan");
            if (!occurrence.questKey().equals(plan.questKey())) {
                throw new IllegalArgumentException("Completion plan does not belong to the Quest occurrence");
            }
        }

        public void requireCompatible() {
            plan.requireCompatible();
        }
    }

    record CompletionOccurrence(
        String occurrenceId,
        String storyNamespace,
        UUID playerId,
        String questKey,
        int cycle
    ) {
        private static final Pattern NAMESPACE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9:._/-]{0,127}");
        private static final Pattern QUEST_KEY = Pattern.compile("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}");

        public CompletionOccurrence {
            requireText(occurrenceId, "occurrence id", 128);
            if (storyNamespace == null || !NAMESPACE.matcher(storyNamespace).matches()) {
                throw new IllegalArgumentException("Story namespace is invalid");
            }
            Objects.requireNonNull(playerId, "playerId");
            if (questKey == null || !QUEST_KEY.matcher(questKey).matches()) {
                throw new IllegalArgumentException("Quest key is invalid");
            }
            if (cycle != 0) throw new IllegalArgumentException("Quest completion cycle must be zero");
            if (!occurrenceId.equals(derivedId(storyNamespace, playerId, questKey, cycle))) {
                throw new IllegalArgumentException("Completion occurrence id is not deterministic");
            }
        }

        public static CompletionOccurrence of(
            String storyNamespace, UUID playerId, String questKey, int cycle
        ) {
            return new CompletionOccurrence(
                derivedId(storyNamespace, playerId, questKey, cycle), storyNamespace, playerId, questKey, cycle);
        }

        private static String derivedId(String namespace, UUID player, String quest, int cycle) {
            requireText(namespace, "Story namespace", 128);
            Objects.requireNonNull(player, "playerId");
            requireText(quest, "Quest key", 128);
            if (cycle != 0) throw new IllegalArgumentException("Quest completion cycle must be zero");
            return UUID.nameUUIDFromBytes(
                (namespace + "\u001f" + player + "\u001f" + quest + "\u001f" + cycle)
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        }
    }

    record CompletionPlan(
        String planId,
        String questKey,
        int version,
        String deploymentId,
        String contentHash,
        String serializedGraph,
        List<ActionDescriptor> actions,
        List<String> requiredCapabilities
    ) {
        private static final Pattern KEY = Pattern.compile("[a-z0-9][a-z0-9:._/-]{0,127}");
        private static final Pattern HASH = Pattern.compile("[0-9a-f]{64}");

        public CompletionPlan {
            requireText(planId, "plan id", 128);
            if (questKey == null || !CompletionOccurrence.QUEST_KEY.matcher(questKey).matches()) {
                throw new IllegalArgumentException("Quest key is invalid");
            }
            if (version < 1) throw new IllegalArgumentException("Completion plan version must be positive");
            requireText(deploymentId, "deployment id", 128);
            if (contentHash == null || !HASH.matcher(contentHash).matches()) {
                throw new IllegalArgumentException("Completion plan content hash must be lowercase SHA-256");
            }
            requireText(serializedGraph, "serialized completion graph", 1_048_576);
            actions = List.copyOf(actions == null ? List.of() : actions);
            requiredCapabilities = List.copyOf(requiredCapabilities == null ? List.of() : requiredCapabilities);
            if (actions.size() > 256) throw new IllegalArgumentException("Completion plan has too many Actions");
            for (String capability : requiredCapabilities) {
                if (capability == null || capability.isBlank() || capability.length() > 128) {
                    throw new IllegalArgumentException("Completion plan contains an invalid capability");
                }
            }
            if (new HashSet<>(requiredCapabilities).size() != requiredCapabilities.size()) {
                throw new IllegalArgumentException("Completion plan capabilities must be unique");
            }
            Set<String> keys = new HashSet<>();
            for (ActionDescriptor action : actions) {
                if (!keys.add(action.key())) throw new IllegalArgumentException("Completion Action keys must be unique");
            }
        }

        public void requireCompatible() {
            if (version != COMPLETION_PLAN_VERSION) {
                throw new IllegalArgumentException("Unsupported Quest completion plan version: " + version);
            }
            requireIntegrity();
        }

        /** Reject a SQLite-valid payload whose graph, descriptors or capabilities were altered. */
        public void requireIntegrity() {
            String expected = contentHashFor(planId, questKey, version, deploymentId, serializedGraph, actions,
                requiredCapabilities);
            if (!contentHash.equals(expected)) {
                throw new IllegalArgumentException("Quest completion plan content hash does not match its payload");
            }
        }

        public static String contentHashFor(
            String planId, String questKey, int version, String deploymentId,
            String serializedGraph, List<ActionDescriptor> actions, List<String> requiredCapabilities
        ) {
            JsonObject payload = new JsonObject();
            payload.addProperty("deploymentId", deploymentId);
            payload.add("graph", JsonParser.parseString(serializedGraph));
            JsonArray descriptors = new JsonArray();
            for (ActionDescriptor action : actions == null ? List.<ActionDescriptor>of() : actions) {
                JsonObject descriptor = new JsonObject();
                descriptor.add("config", JsonParser.parseString(action.serializedConfig()));
                descriptor.addProperty("key", action.key());
                descriptor.addProperty("nodeType", action.nodeType());
                descriptor.addProperty("recoveryClass", action.recoveryClass().wireValue());
                descriptors.add(descriptor);
            }
            payload.add("actions", descriptors);
            payload.addProperty("planId", planId);
            payload.addProperty("planVersion", version);
            payload.addProperty("questKey", questKey);
            JsonArray capabilities = new JsonArray();
            for (String capability : requiredCapabilities == null ? List.<String>of() : requiredCapabilities) {
                capabilities.add(capability);
            }
            payload.add("requiredCapabilities", capabilities);
            payload.addProperty("schemaVersion", version);
            return sha256(CanonicalJson.serialize(payload));
        }

        private static String sha256(String value) {
            try {
                byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
                StringBuilder hex = new StringBuilder(digest.length * 2);
                for (byte item : digest) hex.append(String.format("%02x", item & 0xff));
                return hex.toString();
            } catch (java.security.NoSuchAlgorithmException error) {
                throw new IllegalStateException("SHA-256 is unavailable", error);
            }
        }

    }

    record ActionDescriptor(
        String key,
        String nodeType,
        RecoveryClass recoveryClass,
        String serializedConfig
    ) {
        public ActionDescriptor {
            if (key == null || !CompletionPlan.KEY.matcher(key).matches()) {
                throw new IllegalArgumentException("Completion Action key is invalid");
            }
            requireText(nodeType, "Action node type", 128);
            if (!nodeType.matches("[a-z0-9][a-z0-9:._/-]{0,127}")) {
                throw new IllegalArgumentException("Completion Action node type is invalid");
            }
            Objects.requireNonNull(recoveryClass, "recoveryClass");
            requireText(serializedConfig, "serialized Action config", 65_536);
        }
    }

    private static void requireText(String value, String label, int maxLength) {
        if (value == null || value.isBlank() || value.length() > maxLength) {
            throw new IllegalArgumentException(label + " is missing or too long");
        }
    }
}
