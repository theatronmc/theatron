package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.flow.RetainedFlowInvocationContract;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.util.Set;
import java.util.HashSet;

/** Freezes the published code/graph bindings into the Quest-owned completion latch. */
record QuestCompletionProgram(RetainedFlowInvocationContract.Program program, String root, boolean requiresOnline, Set<String> actions, Set<String> retryableActions) {
    QuestCompletionProgram { actions = Set.copyOf(actions); retryableActions = Set.copyOf(retryableActions); }

    static QuestCompletionDispatcher.CompletionPlan capture(RuntimeMaterializationContext context, QuestCompletionDispatcher.CompletionPlan source) {
        source.requireCompatible();
        JsonObject graph = JsonParser.parseString(source.serializedGraph()).getAsJsonObject();
        if (!graph.keySet().equals(Set.of("program", "requiresOnline", "actionNodes"))) throw new IllegalArgumentException("Quest completion requires an extension program");
        String key = graph.getAsJsonObject("program").get("key").getAsString();
        var published = context.resources().find("theatron:flow.graph", key).orElseThrow(() -> new IllegalArgumentException("Quest completion program is missing from candidate"));
        var lock = context.resources().find("theatron:extensions.lock", "server:extension-lock").orElseThrow(() -> new IllegalArgumentException("Quest completion code lock is missing from candidate"));
        if (published.schemaVersion() != 1 || lock.schemaVersion() != 1) throw new IllegalArgumentException("Unsupported Quest program publication");
        graph.add("publishedGraph", published.body()); graph.add("publicationLock", lock.body());
        String serialized = CanonicalJson.serialize(graph);
        var captured = new QuestCompletionDispatcher.CompletionPlan(source.planId(), source.questKey(), source.version(), source.deploymentId(),
            QuestCompletionDispatcher.CompletionPlan.contentHashFor(source.planId(), source.questKey(), source.version(), source.deploymentId(), serialized, source.actions(), source.requiredCapabilities()),
            serialized, source.actions(), source.requiredCapabilities());
        read(captured);
        return captured;
    }

    static QuestCompletionProgram read(QuestCompletionDispatcher.CompletionPlan plan) {
        plan.requireCompatible();
        JsonObject graph = JsonParser.parseString(plan.serializedGraph()).getAsJsonObject();
        if (!graph.keySet().equals(Set.of("program", "requiresOnline", "actionNodes", "publishedGraph", "publicationLock")))
            throw new IllegalArgumentException("Quest completion has no frozen extension program");
        JsonObject call = graph.getAsJsonObject("program");
        if (!call.keySet().equals(Set.of("key", "root"))) throw new IllegalArgumentException("Invalid Quest invocation");
        String root = call.get("root").getAsString();
        if (!root.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}") || !graph.get("requiresOnline").isJsonPrimitive()
            || !graph.get("requiresOnline").getAsJsonPrimitive().isBoolean()) throw new IllegalArgumentException("Invalid Quest invocation context");
        boolean online = graph.get("requiresOnline").getAsBoolean();
        Set<String> actions = new HashSet<>();
        for (var raw : graph.getAsJsonArray("actionNodes")) if (!raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isString()
            || !actions.add(raw.getAsString())) throw new IllegalArgumentException("Invalid Quest action identity");
        if (actions.size() != plan.actions().size()) throw new IllegalArgumentException("Quest action identities do not cover the plan");
        var published = graph.getAsJsonObject("publishedGraph");
        var lock = graph.getAsJsonObject("publicationLock");
        if (!published.get("lockSha256").equals(lock.get("lockSha256"))) throw new IllegalArgumentException("Quest graph is not bound to its code lock");
        Set<String> nodes = new HashSet<>(), retryableActions = new HashSet<>(); boolean hasRoot = false;
        for (var raw : published.getAsJsonObject("compiled").getAsJsonArray("nodes")) {
            var node = raw.getAsJsonObject(); String id = node.get("id").getAsString();
            if (!nodes.add(id)) throw new IllegalArgumentException("Duplicate Quest program node");
            if (actions.contains(id) && Set.of("theatron:quest.write", "theatron:quest.reward").contains(node.get("entryId").getAsString())) retryableActions.add(id);
            if (id.equals(root)) {
                String expected = online ? "theatron:quest.completion-called" : "theatron:quest.completion-server-called";
                if (!expected.equals(node.get("entryId").getAsString())) throw new IllegalArgumentException("Quest program has an invalid invocation root");
                hasRoot = true;
            }
        }
        if (!hasRoot || !nodes.containsAll(actions)) throw new IllegalArgumentException("Quest invocation targets a missing node");
        // Quest owns historical reward definitions through this immutable completion. Story
        // variables and map points still require the current module's exact frozen identity.
        var retained = new java.util.HashMap<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String>();
        var rewardKeys = plan.actions().stream().filter(action -> action.nodeType().startsWith("action.quest-reward-"))
            .map(action -> com.apeyron.theatron.api.quest.QuestRewardContract.referenceKey(plan.questKey(), action.key())).collect(java.util.stream.Collectors.toSet());
        for (var raw : lock.getAsJsonArray("resources")) {
            var reference = raw.getAsJsonObject(); String kind = reference.get("kind").getAsString(), key = reference.get("key").getAsString();
            if (kind.equals(com.apeyron.theatron.api.quest.QuestReadContract.QUEST_KIND) && key.equals(plan.questKey())
                || kind.equals(com.apeyron.theatron.api.quest.QuestRewardContract.REWARD_KIND) && rewardKeys.contains(key))
                retained.put(new com.apeyron.theatron.api.runtime.RuntimeResourceReference(kind, key), reference.get("sha256").getAsString());
        }
        return new QuestCompletionProgram(new RetainedFlowInvocationContract.Program(call.get("key").getAsString(), lock, published, retained), root, online, actions, retryableActions);
    }
}
