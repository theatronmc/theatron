package com.apeyron.theatron.plugin.provider;

import com.apeyron.theatron.plugin.link.Frames;

import java.time.Instant;

/** One kernel-owned operational resolution; it never changes the certified plan. */
public record ProviderResolution(
    String capability,
    State state,
    String selectedPlugin,
    String reportedVersion,
    String fingerprint,
    Instant probedAt,
    String recommendedPlugin,
    String recommendedVersion,
    java.util.List<String> affectedModules,
    String reason,
    boolean managed,
    ClassLoader selectedClassLoader
) {
    public ProviderResolution(
        String capability,
        State state,
        String selectedPlugin,
        String reportedVersion,
        String fingerprint,
        Instant probedAt,
        String recommendedPlugin,
        String recommendedVersion,
        String affectedModule,
        String reason,
        boolean managed,
        ClassLoader selectedClassLoader
    ) {
        this(capability, state, selectedPlugin, reportedVersion, fingerprint, probedAt,
            recommendedPlugin, recommendedVersion,
            affectedModule == null ? java.util.List.of() : java.util.List.of(affectedModule),
            reason, managed, selectedClassLoader);
    }

    public ProviderResolution {
        affectedModules = affectedModules == null ? java.util.List.of() : affectedModules.stream()
            .filter(value -> value != null && !value.isBlank())
            .distinct()
            .sorted()
            .toList();
        if (reason != null) {
            reason = reason
                .replaceAll("(?i)\\b[a-f0-9]{64}\\b", "[complete digest omitted]")
                .replaceAll("(?i)provider/[A-Za-z0-9._~!$&'()*+,;=:@%/\\-]+", "[private artifact omitted]")
                .replaceAll("[\\p{Cntrl}]", " ")
                .replaceAll("\\s+", " ")
                .trim();
            if (reason.length() > 500) reason = reason.substring(0, 500);
        }
    }

    public enum State {
        CERTIFIED("certified"),
        UNVERIFIED("unverified"),
        INCOMPATIBLE("incompatible"),
        MISSING("missing");

        private final String wireName;

        State(String wireName) { this.wireName = wireName; }
        public String wireName() { return wireName; }
    }

    public boolean shouldProvision() {
        return state == State.MISSING || (state == State.UNVERIFIED && managed);
    }

    public ProviderResolution withAffectedModules(java.util.List<String> modules) {
        return new ProviderResolution(
            capability, state, selectedPlugin, reportedVersion, fingerprint, probedAt,
            recommendedPlugin, recommendedVersion, modules, reason, managed, selectedClassLoader);
    }

    /** Compatibility accessor for callers that still render one owning Runtime Module. */
    public String affectedModule() {
        return affectedModules.isEmpty() ? null : affectedModules.getFirst();
    }

    public Frames.ProviderHealth health() {
        return new Frames.ProviderHealth(
            capability,
            state.wireName(),
            selectedPlugin,
            reportedVersion,
            fingerprint,
            probedAt.toString(),
            recommendedPlugin,
            recommendedVersion,
            reason,
            affectedModules);
    }
}
