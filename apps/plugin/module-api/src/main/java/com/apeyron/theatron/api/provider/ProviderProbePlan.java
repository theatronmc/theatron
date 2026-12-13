package com.apeyron.theatron.api.provider;

import java.util.Objects;

/**
 * Two-phase compatibility probe: optional preparation runs off-main, while verification runs on
 * Paper's main thread immediately before the consuming Runtime Module is activated.
 */
public interface ProviderProbePlan {
    boolean requiresAsyncPreparation();

    PreparedProbe prepare() throws Exception;

    static ProviderProbePlan mainThread(Verifier verifier) {
        Objects.requireNonNull(verifier, "provider verifier");
        return new ProviderProbePlan() {
            @Override public boolean requiresAsyncPreparation() { return false; }
            @Override public PreparedProbe prepare() { return verifier::verify; }
        };
    }

    static ProviderProbePlan async(Preparation preparation) {
        Objects.requireNonNull(preparation, "provider preparation");
        return new ProviderProbePlan() {
            @Override public boolean requiresAsyncPreparation() { return true; }
            @Override public PreparedProbe prepare() throws Exception { return preparation.prepare(); }
        };
    }

    @FunctionalInterface
    interface Preparation {
        PreparedProbe prepare() throws Exception;
    }

    @FunctionalInterface
    interface PreparedProbe {
        ProviderProbeResult verify() throws Exception;
    }

    @FunctionalInterface
    interface Verifier {
        ProviderProbeResult verify() throws Exception;
    }
}
