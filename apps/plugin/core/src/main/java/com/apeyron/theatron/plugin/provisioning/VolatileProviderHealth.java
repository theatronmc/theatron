package com.apeyron.theatron.plugin.provisioning;

import java.util.List;

/** Connection-owned, generation-guarded live evidence. It is deliberately never persisted. */
final class VolatileProviderHealth<T> {
    private long generation;
    private List<T> evidence = List.of();

    synchronized long beginConnection() {
        generation += 1;
        evidence = List.of();
        return generation;
    }

    synchronized boolean replace(long ownerGeneration, List<T> replacement) {
        if (ownerGeneration != generation) return false;
        evidence = List.copyOf(replacement);
        return true;
    }

    synchronized boolean clear(long ownerGeneration) {
        if (ownerGeneration != generation) return false;
        evidence = List.of();
        generation += 1;
        return true;
    }

    synchronized boolean owns(long ownerGeneration) {
        return ownerGeneration == generation;
    }

    synchronized List<T> snapshot() {
        return evidence;
    }
}
