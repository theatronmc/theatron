package com.apeyron.theatron.module.flow;

import java.util.Map;
import java.util.Set;

/** A global event subscription points at a qualified program, never a second executable graph. */
record GlobalWorkflow(String key, String ownerKey, String ownerLabel, String root,
                      Map<String, FlowRewardJournal.Policy> rewards, Map<String, String> writes,
                      Set<String> durableNodes) {
    GlobalWorkflow { rewards = Map.copyOf(rewards); writes = Map.copyOf(writes); durableNodes = Set.copyOf(durableNodes); }
}
