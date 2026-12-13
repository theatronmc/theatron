package com.apeyron.theatron.api;

import java.util.Optional;
import java.util.Set;

public interface ModuleRegistry {
    boolean isEnabled(String id);
    Optional<String> version(String id);
    Set<String> enabledIds();
    default Set<String> providedCapabilities() { return Set.of(); }
}
