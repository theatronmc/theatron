package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.runtime.*;
import com.google.gson.JsonObject;
import java.util.*;

/** Global event/filter metadata references qualified programs; execution belongs to the extension host. */
final class GameplayFlowMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "theatron:flow.book";
    private final GameplayEventRouter router;
    private final GlobalWorkflowExecutor runner;
    GameplayFlowMaterializer(GameplayEventRouter router, GlobalWorkflowExecutor runner) { this.router = router; this.runner = runner; }
    @Override public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("global-gameplay-flow", new RuntimeResourceKind(RESOURCE_KIND, 3), List.of("flow"));
    }
    @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
        var desired = compile(context, resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "global-gameplay-flow"; }
            @Override public void apply() {}
            @Override public void publish() { runner.cancelAll(); router.publish(desired); }
            @Override public void compensate(RuntimeMaterializationContext previous, List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
                var restored = compile(previous, resources); runner.cancelAll(); router.publish(restored);
            }
        };
    }
    static GameplaySubscriberCatalog compile(RuntimeMaterializationContext context, List<RuntimeResourceView> resources) throws InvalidRuntimeResourceException {
        try {
            require(resources.size() <= 1, "Duplicate global Flow Book");
            var catalog = GameplaySubscriberCatalog.builder(); var keys = new HashSet<String>();
            for (var resource : resources) {
                require(resource.kind().equals(RESOURCE_KIND) && resource.schemaVersion() == 3, "Unsupported global workflow");
                var body = resource.body(); require(body.keySet().equals(Set.of("triggers")), "Invalid global metadata");
                for (var raw : body.getAsJsonArray("triggers")) {
                    var trigger = raw.getAsJsonObject();
                    require(trigger.keySet().equals(Set.of("id", "nodeType", "config", "ownerKey", "ownerLabel", "program", "rewards", "writes", "durableNodes")), "Invalid global trigger");
                    String id = text(trigger, "id"), nodeType = text(trigger, "nodeType");
                    var type = GameplayEventRouter.EventType.fromNodeType(nodeType); require(type != null, "Unknown event type");
                    var config = trigger.getAsJsonObject("config");
                    require(eventTypeName(type).equals(text(config, "eventType")), "Event metadata type mismatch");
                    var program = trigger.getAsJsonObject("program");
                    require(program.keySet().equals(Set.of("key", "root")), "Invalid program reference");
                    String key = text(program, "key"), root = text(program, "root");
                    require(key.startsWith("module:global/") && keys.add(key), "Duplicate or invalid global program");
                    var graph = context.resources().find("theatron:flow.graph", key).orElseThrow(() -> new IllegalArgumentException("Missing global program"));
                    var nodes = new HashMap<String, JsonObject>();
                    graph.body().getAsJsonObject("compiled").getAsJsonArray("nodes").forEach(node -> nodes.put(text(node.getAsJsonObject(), "id"), node.getAsJsonObject()));
                    require(nodes.containsKey(root) && text(nodes.get(root), "entryId").equals("theatron:gameplay.global-called"), "Invalid global root");
                    var rewards = new HashMap<String, FlowRewardJournal.Policy>();
                    trigger.getAsJsonObject("rewards").entrySet().forEach(policy -> {
                        var action = nodes.get(policy.getKey());
                        require(action != null && Set.of("theatron:player.give-item", "theatron:player.give-experience").contains(text(action, "entryId")), "Invalid reward node");
                        var value = policy.getValue().getAsJsonObject();
                        require(value.keySet().equals(Set.of("actionKey", "cooldownSeconds")), "Invalid reward metadata");
                        rewards.put(policy.getKey(), new FlowRewardJournal.Policy(text(value, "actionKey"), value.get("cooldownSeconds").getAsBigDecimal().longValueExact()));
                    });
                    var writes = new HashMap<String, String>();
                    trigger.getAsJsonObject("writes").entrySet().forEach(write -> {
                        var action = nodes.get(write.getKey()); String variable = write.getValue().getAsString();
                        require(action != null && text(action, "entryId").matches("theatron:story\\.(boolean|integer|decimal|enum)-(set|add)")
                            && variable.equals(action.getAsJsonObject("configuration").getAsJsonObject("variable").get("key").getAsString()), "Invalid Story write metadata");
                        writes.put(write.getKey(), variable);
                    });
                    var durable = new HashSet<String>();
                    trigger.getAsJsonArray("durableNodes").forEach(node -> { String target = node.getAsString(); require(nodes.containsKey(target) && durable.add(target), "Invalid durable node"); });
                    var flow = new GlobalWorkflow(key, text(trigger, "ownerKey"), text(trigger, "ownerLabel"), root, rewards, writes, durable);
                    String filter = filter(config, type);
                    if (type == GameplayEventRouter.EventType.EXTENSION_EVENT) {
                        require(filter.matches("[a-f0-9]{64}") && key.equals("module:global/" + filter), "Invalid extension trigger page");
                        require(context.resources().find("theatron:flow.graph", "flow-page-extension-trigger/" + filter).isPresent(), "Missing extension trigger graph");
                    }
                    String operator = null; Integer amount = null;
                    if (type == GameplayEventRouter.EventType.ITEM_PICKUP && config.has("amount") && !config.get("amount").isJsonNull()) {
                        var value = config.getAsJsonObject("amount"); operator = text(value, "operator"); amount = value.get("value").getAsBigDecimal().intValueExact();
                        require(Set.of("eq", "gte", "lte").contains(operator) && amount >= 1 && amount <= 64, "Invalid quantity filter");
                    }
                    String interaction = type == GameplayEventRouter.EventType.BLOCK_INTERACTION ? string(config, "interaction", null) : null;
                    require(interaction == null || Set.of("left-click", "right-click").contains(interaction), "Invalid click filter");
                    catalog.add(type, filter, flow, id, operator, amount, interaction);
                }
            }
            return catalog.build();
        } catch (RuntimeException invalid) { throw new InvalidRuntimeResourceException("Invalid global workflow: " + invalid.getMessage()); }
    }
    private static String text(JsonObject source, String key) {
        String value = string(source, key, null); require(value != null && !value.isBlank() && value.length() <= 512, "Invalid " + key); return value;
    }
    private static String string(JsonObject source, String key, String fallback) {
        var value = source.get(key); if (value == null || value.isJsonNull()) return fallback;
        require(value.isJsonPrimitive() && value.getAsJsonPrimitive().isString(), "Invalid " + key); return value.getAsString();
    }
    private static void require(boolean accepted, String message) { if (!accepted) throw new IllegalArgumentException(message); }
    private static String eventTypeName(GameplayEventRouter.EventType eventType) {
        return switch (eventType) {
            case PLAYER_JOIN -> "player.join";
            case PLAYER_RESPAWN -> "player.respawn";
            case BLOCK_BREAK -> "block.break";
            case BLOCK_PLACE -> "block.place";
            case BLOCK_INTERACTION -> "block.interact";
            case ENTITY_KILL -> "entity.kill";
            case ITEM_PICKUP -> "item.pickup";
            case NPC_INTERACTION -> "npc.interaction";
            case REGION_ENTER -> "region.enter";
            case REGION_EXIT -> "region.exit";
            case VARIABLE_CHANGE -> "story.variable-changed";
            case PLAYER_QUIT -> "player.quit";
            case PLAYER_DEATH -> "player.death";
            case PLAYER_WORLD_CHANGE -> "player.world-change";
            case PLAYER_TELEPORT -> "player.teleport";
            case PLAYER_KILL_PLAYER -> "player.kill-player";
            case PLAYER_GAMEMODE_CHANGE -> "player.gamemode-change";
            case PLAYER_HELD_SLOT_CHANGE -> "player.held-slot-change";
            case ITEM_CONSUME -> "item.consume";
            case ITEM_DROP -> "item.drop";
            case ITEM_CRAFT -> "item.craft";
            case ITEM_EQUIP -> "item.equip";
            case ITEM_UNEQUIP -> "item.unequip";
            case PLAYER_HIT_ENTITY -> "player.hit-entity";
            case PLAYER_DAMAGED -> "player.damaged";
            case PROJECTILE_HIT_BLOCK -> "projectile.hit-block";
            case PROJECTILE_HIT_ENTITY -> "projectile.hit-entity";
            case QUEST_STARTED -> "quest.started";
            case QUEST_COMPLETED -> "quest.completed";
            case QUEST_STATUS_CHANGED -> "quest.status-changed";
            case OBJECTIVE_PROGRESSED -> "objective.progressed";
            case OBJECTIVE_COMPLETED -> "objective.completed";
            case NPC_ATTACKED -> "npc.attacked";
            case NPC_DIED -> "npc.died";
            case EXTENSION_EVENT -> "extension.event";
        };
    }

    private static String filter(JsonObject config, GameplayEventRouter.EventType type) {
        if (type == null) return "*";
        String key = switch (type) {
            case BLOCK_BREAK, BLOCK_PLACE, BLOCK_INTERACTION -> "blockKey";
            case ENTITY_KILL -> "entityType";
            case ITEM_PICKUP -> "itemKey";
            case NPC_INTERACTION -> "npcKey";
            case REGION_ENTER, REGION_EXIT -> "regionKey";
            case VARIABLE_CHANGE -> "variableKey";
            case ITEM_CONSUME, ITEM_DROP, ITEM_CRAFT, ITEM_EQUIP, ITEM_UNEQUIP -> "itemKey";
            case PLAYER_HIT_ENTITY, PROJECTILE_HIT_ENTITY -> "entityType";
            case NPC_ATTACKED -> "npcKey";
            case NPC_DIED -> "npcKey";
            case EXTENSION_EVENT -> "pageDigest";
            case PROJECTILE_HIT_BLOCK -> "blockKey";
            case QUEST_STARTED, QUEST_COMPLETED, QUEST_STATUS_CHANGED -> "questKey";
            case OBJECTIVE_PROGRESSED, OBJECTIVE_COMPLETED -> "objectiveKey";
            case PLAYER_JOIN, PLAYER_RESPAWN, PLAYER_QUIT, PLAYER_DEATH, PLAYER_WORLD_CHANGE,
                PLAYER_TELEPORT, PLAYER_KILL_PLAYER, PLAYER_GAMEMODE_CHANGE, PLAYER_HELD_SLOT_CHANGE,
                PLAYER_DAMAGED -> "filter";
        };
        String value = string(config, key, null);
        if (value == null) value = string(config, "filter", null);
        if (value == null) value = string(config, "key", null);
        return value == null ? "*" : value;
    }


}
