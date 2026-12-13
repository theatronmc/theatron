package com.apeyron.theatron.api.provider;

import com.apeyron.theatron.api.Registration;
import com.google.gson.JsonObject;

import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;

/**
 * The kernel's provider ownership ledger, read-only, and the plans it committed (ADR-0147 §4, §7).
 * Provider names are Paper plugin names as the plan pins them (e.g. {@code Geyser-Spigot}).
 */
public interface ManagedProviders {
    /** Who put a managed provider's jar on the server. */
    enum Origin {
        /** Theatron downloaded and placed it; removed again when the plan drops it. */
        INSTALLED,
        /** The operator's own jar, which Theatron updates but never downgrades nor deletes. */
        ADOPTED;

        /** The wire value of {@code BedrockProviderOrigin}. */
        public String wire() {
            return this == INSTALLED ? "installed" : "adopted";
        }
    }

    /** The provider's origin, or empty when the ledger does not manage it. */
    Optional<Origin> origin(String providerName);

    /**
     * True when a module may write this provider's configuration: Theatron INSTALLED it and its
     * {@code config.yml} was not there before that first placement. An adopted provider's
     * configuration, and one left behind by the operator's own earlier install, stay the
     * operator's: read and reported, never written.
     */
    boolean ownsConfiguration(String providerName);

    /**
     * True while the first-install seed a module descriptor declares for this provider
     * ({@code provider-seeds}) has not been completed. Only ever true for a provider Theatron
     * INSTALLED; the kernel attached the seed when it placed the jar for the first time and applies
     * its system properties at every boot until {@link #completeSeed}.
     */
    boolean seedPending(String providerName);

    /** Records the seed done, durably and off the main thread. Idempotent; it never runs again. */
    CompletableFuture<Void> completeSeed(String providerName);

    /**
     * Every Server Module Plan the kernel commits to disk, the latest one replayed on registration.
     * Through a {@code ModuleContext} the listener always runs on the main thread (a replay while
     * registering on the main thread runs before this call returns); the kernel itself publishes
     * from its provisioning worker. {@code restartPending} is true when committed provider jars wait
     * for a restart.
     */
    Registration onPlanCommitted(Consumer<PlanCommit> listener);

    /**
     * @param providerFailures optional pins (Bedrock Set members) that could not be placed in this
     *                         batch, by provider name, with a short reason; the next notice retries
     */
    record PlanCommit(JsonObject plan, boolean restartPending, java.util.Map<String, String> providerFailures) {
        public PlanCommit(JsonObject plan, boolean restartPending) {
            this(plan, restartPending, java.util.Map.of());
        }

        public PlanCommit {
            plan = plan == null ? new JsonObject() : plan.deepCopy();
            providerFailures = providerFailures == null ? java.util.Map.of() : java.util.Map.copyOf(providerFailures);
        }

        /** A private copy of one named plan section, e.g. {@code bedrock}. */
        public Optional<JsonObject> section(String name) {
            var section = plan.get(name);
            return section != null && section.isJsonObject()
                ? Optional.of(section.getAsJsonObject().deepCopy()) : Optional.empty();
        }
    }
}
