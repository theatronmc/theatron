package com.apeyron.theatron.module.flow;

import com.google.gson.JsonObject;
import java.util.List;
import java.util.Map;

/** Trigger metadata only. Executable actions belong to the qualified extension program. */
record ScopedWorkflow(String key, String scope, String ownerKey, String ownerLabel, List<Trigger> triggers) {
    ScopedWorkflow { triggers = List.copyOf(triggers); }
    Trigger trigger(String type) { return triggers.stream().filter(trigger -> trigger.nodeType().equals(type)).findFirst().orElse(null); }
    record Trigger(String id, String nodeType, JsonObject config, String graphKey, String root, Map<String, FlowRewardJournal.Policy> rewards) {
        Trigger { config = config.deepCopy(); rewards = Map.copyOf(rewards); }
        @Override public JsonObject config() { return config.deepCopy(); }
    }
}
