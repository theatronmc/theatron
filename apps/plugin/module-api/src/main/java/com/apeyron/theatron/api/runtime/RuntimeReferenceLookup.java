package com.apeyron.theatron.api.runtime;

import java.util.Map;
import java.util.Set;

/** Pure candidate-snapshot lookup. A missing identity is unavailable, never a current-state fallback. */
@FunctionalInterface
public interface RuntimeReferenceLookup {
    int MAX_REFERENCES = 128;
    RuntimeReferenceLookup NONE = requested -> Map.of();
    Map<RuntimeResourceReference, String> resolve(Set<RuntimeResourceReference> requested) throws Exception;
}
