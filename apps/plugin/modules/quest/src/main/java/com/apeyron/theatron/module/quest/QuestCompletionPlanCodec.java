package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.util.ArrayList;
import java.util.List;

/** Canonical durable representation of the immutable plan carried by a latch. */
final class QuestCompletionPlanCodec {
    private QuestCompletionPlanCodec() {}

    static String encode(QuestCompletionDispatcher.CompletionPlan plan) {
        JsonObject root = new JsonObject();
        root.addProperty("contentHash", plan.contentHash());
        root.addProperty("deploymentId", plan.deploymentId());
        root.add("graph", JsonParser.parseString(plan.serializedGraph()));
        root.addProperty("planId", plan.planId());
        root.addProperty("schemaVersion", QuestCompletionDispatcher.COMPLETION_PLAN_VERSION);
        root.addProperty("planVersion", plan.version());
        root.addProperty("questKey", plan.questKey());

        JsonArray actions = new JsonArray();
        for (QuestCompletionDispatcher.ActionDescriptor action : plan.actions()) {
            JsonObject item = new JsonObject();
            item.addProperty("config", action.serializedConfig());
            item.addProperty("key", action.key());
            item.addProperty("nodeType", action.nodeType());
            item.addProperty("recoveryClass", action.recoveryClass().wireValue());
            actions.add(item);
        }
        root.add("actions", actions);
        JsonArray capabilities = new JsonArray();
        plan.requiredCapabilities().forEach(capabilities::add);
        root.add("requiredCapabilities", capabilities);
        return CanonicalJson.serialize(root);
    }

    static QuestCompletionDispatcher.CompletionPlan decode(String serialized) {
        try {
            JsonElement rawRoot = JsonParser.parseString(serialized);
            if (!rawRoot.isJsonObject()) throw new IllegalArgumentException("Plan root is not an object");
            JsonObject root = rawRoot.getAsJsonObject();
            JsonElement graph = root.get("graph");
            if (graph == null || graph.isJsonNull() || graph.isJsonPrimitive()) {
                throw new IllegalArgumentException("Plan graph is missing or not structured");
            }
            if (!root.has("schemaVersion")
                || root.get("schemaVersion").getAsInt() != QuestCompletionDispatcher.COMPLETION_PLAN_VERSION) {
                throw new IllegalArgumentException("Unsupported completion plan schema version");
            }
            JsonElement rawActions = root.get("actions");
            if (rawActions == null || !rawActions.isJsonArray()) throw new IllegalArgumentException("Plan Actions are missing");
            List<QuestCompletionDispatcher.ActionDescriptor> actions = new ArrayList<>();
            for (JsonElement raw : rawActions.getAsJsonArray()) {
                if (!raw.isJsonObject()) throw new IllegalArgumentException("Plan Action is not an object");
                JsonObject action = raw.getAsJsonObject();
                JsonElement config = action.get("config");
                if (config == null || !config.isJsonPrimitive() || !config.getAsJsonPrimitive().isString()) {
                    throw new IllegalArgumentException("Plan Action config is not serialized");
                }
                JsonElement parsedConfig = JsonParser.parseString(config.getAsString());
                if (!parsedConfig.isJsonObject()) throw new IllegalArgumentException("Plan Action config is not an object");
                actions.add(new QuestCompletionDispatcher.ActionDescriptor(
                    action.get("key").getAsString(), action.get("nodeType").getAsString(),
                    QuestCompletionDispatcher.RecoveryClass.fromWire(action.get("recoveryClass").getAsString()),
                    action.get("config").getAsString()));
            }
            JsonElement rawCapabilities = root.get("requiredCapabilities");
            if (rawCapabilities == null || !rawCapabilities.isJsonArray()) {
                throw new IllegalArgumentException("Plan capabilities are missing");
            }
            List<String> capabilities = new ArrayList<>();
            for (JsonElement raw : rawCapabilities.getAsJsonArray()) {
                if (!raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isString()) {
                    throw new IllegalArgumentException("Plan capability is not a string");
                }
                capabilities.add(raw.getAsString());
            }
            return new QuestCompletionDispatcher.CompletionPlan(
                root.get("planId").getAsString(), root.get("questKey").getAsString(),
                root.get("planVersion").getAsInt(), root.get("deploymentId").getAsString(),
                root.get("contentHash").getAsString(),
                CanonicalJson.serialize(graph), actions, capabilities);
        } catch (RuntimeException error) {
            throw new IllegalArgumentException("Malformed Quest completion plan", error);
        }
    }
}
