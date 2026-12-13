package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.runtime.RuntimeResourceLookup;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

/** Snapshot-owned copies let modules freeze dependencies before any participant becomes active. */
final class RuntimeCandidateResources {
    private RuntimeCandidateResources() {}
    private record Key(String kind, String key) {}
    static RuntimeResourceLookup of(RuntimeSnapshot snapshot) {
        Map<Key, RuntimeSnapshot.RuntimeResource> resources = new HashMap<>();
        for (var resource : snapshot.resources()) {
            var key = new Key(resource.kind(), resource.key());
            if (resources.putIfAbsent(key, resource) != null) throw new IllegalArgumentException("Duplicate candidate resource: " + resource.key());
        }
        var immutable = Map.copyOf(resources);
        return (kind, key) -> Optional.ofNullable(immutable.get(new Key(kind, key))).map(resource ->
            new RuntimeResourceView(resource.key(), resource.kind(), resource.schemaVersion(),
                resource.body(), resource.requiredCapabilities(), resource.assetHashes()));
    }
}
