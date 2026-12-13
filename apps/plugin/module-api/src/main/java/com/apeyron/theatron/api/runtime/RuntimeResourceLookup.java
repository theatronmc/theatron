package com.apeyron.theatron.api.runtime;

import java.util.Optional;

/** Immutable resources from this candidate snapshot, never a lookup into the active deployment. */
@FunctionalInterface
public interface RuntimeResourceLookup {
    RuntimeResourceLookup NONE = (kind, key) -> Optional.empty();
    Optional<RuntimeResourceView> find(String kind, String key);
}
