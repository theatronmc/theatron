package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.runtime.*;
import com.google.gson.JsonObject;
import java.util.*;

/** The cloud compiles execution. Paper validates only the module-owned trigger/program relationship. */
final class ScopedFlowMaterializer implements RuntimeMaterializer {
    private static final String GRAPH_KIND = "theatron:flow.graph";
    private static final Map<String, Set<String>> STARTS = Map.of(
        "npc", Set.of("event.npc-right-click", "event.npc-left-click", "event.npc-damaged", "event.npc-proximity"), "region", Set.of("event.region-enter", "event.region-exit", "event.region-inside"),
        "point", Set.of("event.point-proximity"), "spawn", Set.of("event.spawn-first-entry", "event.spawn-respawn"));
    private final ScopedWorkflowStore store;
    private final FlowStateStore state;
    private final ScopedWorkflowExecutor executor;
    private final com.apeyron.theatron.api.AsyncExecutor durable;
    ScopedFlowMaterializer(ScopedWorkflowStore store, FlowStateStore state, ScopedWorkflowExecutor executor, com.apeyron.theatron.api.AsyncExecutor durable) {
        this.store = store; this.state = state; this.executor = executor; this.durable = durable;
    }
    @Override public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("scoped-flows", new RuntimeResourceKind("theatron:flow.scoped", 3), List.of("flow"));
    }
    @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
        var desired = parse(context, resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "scoped-flows"; }
            @Override public void apply() {}
            @Override public void publish() { executor.cancelAll(); state.activateDeployment(context.deploymentContext()); store.replaceAll(desired); }
            @Override public void afterPublish() { durable.execute(() -> state.retirePreviousDeployments(context.acquiredDeploymentId())); }
            @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
                var restored = parse(previous, resources); executor.cancelAll(); state.activateDeployment(previous.deploymentContext()); store.replaceAll(restored);
            }
        };
    }
    static List<ScopedWorkflow> parse(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
        try {
            var result = new ArrayList<ScopedWorkflow>(); var owners = new HashSet<String>();
            for (var resource : resources) {
                require(resource.schemaVersion() == 3 && resource.kind().equals("theatron:flow.scoped"), "Unsupported scoped workflow");
                var body = resource.body(); require(body.keySet().equals(Set.of("scope", "ownerKey", "ownerLabel", "triggers")), "Invalid scoped metadata");
                String scope = text(body, "scope"), owner = text(body, "ownerKey");
                require(STARTS.containsKey(scope) && owners.add(scope + ":" + owner), "Invalid or duplicate workflow owner");
                var triggers = new ArrayList<ScopedWorkflow.Trigger>(); var types = new HashSet<String>();
                for (var raw : body.getAsJsonArray("triggers")) {
                    var trigger = raw.getAsJsonObject();
                    require(trigger.keySet().equals(Set.of("id", "nodeType", "config", "program", "rewards")), "Invalid trigger metadata");
                    String type = text(trigger, "nodeType"); require(STARTS.get(scope).contains(type) && types.add(type), "Invalid or duplicate trigger");
                    var program = trigger.getAsJsonObject("program");
                    String key = text(program, "key"), root = text(program, "root");
                    require(key.startsWith("module:gameplay/") && program.keySet().equals(Set.of("key", "root")), "Invalid gameplay program reference");
                    var graph = context.resources().find(GRAPH_KIND, key).orElseThrow(() -> new IllegalArgumentException("Missing gameplay program"));
                    var nodes = graph.body().getAsJsonObject("compiled").getAsJsonArray("nodes");
                    var byId = new HashMap<String, JsonObject>(); nodes.forEach(node -> byId.put(text(node.getAsJsonObject(), "id"), node.getAsJsonObject()));
                    var entry = byId.get(root);
                    require(entry != null && text(entry, "entryId").equals(scope.equals("npc") ? "theatron:gameplay.npc-called" : "theatron:gameplay.called"), "Invalid gameplay root");
                    var policies = new HashMap<String, FlowRewardJournal.Policy>();
                    for (var policy : trigger.getAsJsonObject("rewards").entrySet()) {
                        var action = byId.get(policy.getKey());
                        require(action != null && Set.of("theatron:player.give-item", "theatron:player.give-experience").contains(text(action, "entryId")), "Reward policy does not target a reward");
                        var value = policy.getValue().getAsJsonObject();
                        require(value.keySet().equals(Set.of("actionKey", "cooldownSeconds")), "Invalid reward metadata");
                        long cooldown = value.get("cooldownSeconds").getAsBigDecimal().longValueExact();
                        policies.put(policy.getKey(), new FlowRewardJournal.Policy(text(value, "actionKey"), cooldown));
                    }
                    triggers.add(new ScopedWorkflow.Trigger(text(trigger, "id"), type, trigger.getAsJsonObject("config"), key, root, policies));
                }
                require(!triggers.isEmpty(), "Missing workflow triggers");
                result.add(new ScopedWorkflow(resource.key(), scope, owner, text(body, "ownerLabel"), triggers));
            }
            return List.copyOf(result);
        } catch (RuntimeException invalid) { throw new InvalidRuntimeResourceException("Invalid scoped workflow: " + invalid.getMessage()); }
    }
    private static String text(JsonObject object, String key) {
        var value = object.get(key);
        require(value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() && !value.getAsString().isBlank() && value.getAsString().length() <= 512, "Invalid " + key);
        return value.getAsString();
    }
    private static void require(boolean condition, String message) { if (!condition) throw new IllegalArgumentException(message); }
}
