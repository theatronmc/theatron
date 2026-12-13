package com.apeyron.theatron.api.provider;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;

/** One provider contract, its accepted Paper identities and its certified recommendation. */
public record ProviderRequirement(
    String capability,
    List<String> candidates,
    String recommended
) {
    public ProviderRequirement {
        if (!ProviderCapabilities.ALL.contains(capability)) {
            throw new IllegalArgumentException("Unknown provider capability: " + capability);
        }
        if (recommended == null || recommended.isBlank() || recommended.length() > 128) {
            throw new IllegalArgumentException("Provider recommendation is missing or invalid");
        }
        if (candidates == null || candidates.isEmpty()) {
            throw new IllegalArgumentException("Provider candidates are required");
        }
        var canonical = new ArrayList<String>();
        var identities = new HashSet<String>();
        for (String candidate : candidates) {
            if (candidate == null || candidate.isBlank() || candidate.length() > 128
                || !identities.add(candidate.toLowerCase(Locale.ROOT))) {
                throw new IllegalArgumentException("Provider candidates contain an invalid identity");
            }
            canonical.add(candidate);
        }
        if (!identities.contains(recommended.toLowerCase(Locale.ROOT))) {
            throw new IllegalArgumentException("Recommended provider must be one of the candidates");
        }
        canonical.sort(String::compareTo);
        candidates = List.copyOf(canonical);
    }
}
