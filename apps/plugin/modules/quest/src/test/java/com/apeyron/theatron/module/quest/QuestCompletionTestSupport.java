package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.List;

/** Test-only builder support for the same integrity hash used by the runtime wire codec. */
final class QuestCompletionTestSupport {
    private QuestCompletionTestSupport() {}

    private static final java.util.Map<String, com.apeyron.theatron.api.runtime.RuntimeResourceView> programs = new java.util.concurrent.ConcurrentHashMap<>();
    private static final String HASH = "a".repeat(64);
    /** Synthetic candidate resources for module tests. Actual code qualification has separate host tests. */
    static com.apeyron.theatron.api.runtime.RuntimeMaterializationContext context() {
        return com.apeyron.theatron.api.runtime.RuntimeMaterializationContext.local().withResources((kind, key) -> {
            if (kind.equals("theatron:extensions.lock") && key.equals("server:extension-lock")) {
                JsonObject lock = new JsonObject(); lock.addProperty("lockSha256", HASH); lock.add("resources", new com.google.gson.JsonArray());
                return java.util.Optional.of(new com.apeyron.theatron.api.runtime.RuntimeResourceView(key, kind, 1, lock, List.of(), List.of()));
            }
            return java.util.Optional.ofNullable(programs.get(kind + "/" + key));
        });
    }
    static JsonObject withProgram(JsonObject plan) {
        JsonObject graph = plan.getAsJsonObject("graph");
        JsonObject published;
        if (graph.has("publishedGraph")) {
            published = graph.remove("publishedGraph").getAsJsonObject(); graph.remove("publicationLock");
        } else {
            graph = new JsonObject(); JsonObject call = new JsonObject();
            call.addProperty("key", "module:quest/" + java.util.UUID.nameUUIDFromBytes((plan.get("planId").getAsString() + CanonicalJson.serialize(plan.get("actions"))).getBytes(java.nio.charset.StandardCharsets.UTF_8))); call.addProperty("root", "called");
            graph.add("program", call); graph.addProperty("requiresOnline", false);
            var ids = new com.google.gson.JsonArray(); var nodes = new com.google.gson.JsonArray();
            JsonObject root = new JsonObject(); root.addProperty("id", "called"); root.addProperty("entryId", "theatron:quest.completion-server-called"); nodes.add(root);
            int index = 0;
            for (var raw : plan.getAsJsonArray("actions")) {
                String id = "action" + index++; ids.add(id);
                JsonObject node = new JsonObject(); node.addProperty("id", id);
                node.addProperty("entryId", raw.getAsJsonObject().get("nodeType").getAsString().equals("action.variable-set") ? "theatron:quest.write" : "theatron:player.message"); nodes.add(node);
            }
            graph.add("actionNodes", ids); JsonObject compiled = new JsonObject(); compiled.add("nodes", nodes);
            published = new JsonObject(); published.add("compiled", compiled); published.addProperty("graphSha256", HASH); published.addProperty("lockSha256", HASH);
            plan.add("graph", graph);
        }
        String key = graph.getAsJsonObject("program").get("key").getAsString();
        programs.put("theatron:flow.graph/" + key, new com.apeyron.theatron.api.runtime.RuntimeResourceView(key, "theatron:flow.graph", 1, published, List.of(), List.of()));
        return withContentHash(plan);
    }

    static JsonObject withContentHash(JsonObject plan) {
        List<QuestCompletionDispatcher.ActionDescriptor> actions = new ArrayList<>();
        for (var raw : plan.getAsJsonArray("actions")) {
            JsonObject action = raw.getAsJsonObject();
            actions.add(new QuestCompletionDispatcher.ActionDescriptor(
                action.get("key").getAsString(), action.get("nodeType").getAsString(),
                QuestCompletionDispatcher.RecoveryClass.fromWire(action.get("recoveryClass").getAsString()),
                CanonicalJson.serialize(action.getAsJsonObject("config"))));
        }
        List<String> capabilities = new ArrayList<>();
        for (var raw : plan.getAsJsonArray("requiredCapabilities")) capabilities.add(raw.getAsString());
        String hash = QuestCompletionDispatcher.CompletionPlan.contentHashFor(
            plan.get("planId").getAsString(), plan.get("questKey").getAsString(),
            plan.get("planVersion").getAsInt(), plan.get("deploymentId").getAsString(),
            CanonicalJson.serialize(plan.get("graph")), actions, capabilities);
        plan.addProperty("contentHash", hash);
        return plan;
    }
}
