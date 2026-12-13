package com.apeyron.theatron.module.flow;

import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;

final class ScopedWorkflowStore {
    private Map<String, ScopedWorkflow> workflows = Map.of();
    /** Derived once per replacement: the NPC proximity poll reads it every second. */
    private Map<String, Integer> npcProximityRadii = Map.of();
    synchronized void replaceAll(List<ScopedWorkflow> desired) {
        var next = new LinkedHashMap<String, ScopedWorkflow>();
        for (var flow : desired) if (next.put(flow.scope() + ":" + flow.ownerKey(), flow) != null) throw new IllegalArgumentException("Duplicate scoped workflow");
        var radii = NpcFlowTriggerRuntime.proximityRadii(next.values());
        workflows = Map.copyOf(next);
        npcProximityRadii = radii;
    }
    synchronized ScopedWorkflow get(String scope, String owner) { return workflows.get(scope + ":" + owner); }
    synchronized Map<String, Integer> npcProximityRadii() { return npcProximityRadii; }
    synchronized boolean owns(ScopedWorkflow flow) { return get(flow.scope(), flow.ownerKey()) == flow; }
}
