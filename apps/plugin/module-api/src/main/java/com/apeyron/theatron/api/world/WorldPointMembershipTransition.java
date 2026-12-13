package com.apeyron.theatron.api.world;

import java.util.Set;
import java.util.UUID;

public record WorldPointMembershipTransition(
    UUID playerId,
    Set<String> current,
    Set<String> entered,
    Set<String> exited
) {
    public WorldPointMembershipTransition {
        current = Set.copyOf(current);
        entered = Set.copyOf(entered);
        exited = Set.copyOf(exited);
    }
}
