package com.apeyron.theatron.api.runtime;

import java.util.List;

/**
 * A prepared, mutation-owning runtime transition.
 *
 * <p>The runtime may call {@link #compensate(RuntimeMaterializationContext, List)} after
 * {@link #apply()} completed no mutations, some mutations and threw, or completed successfully.
 * Implementations must therefore track their completed mutations, compensate idempotently, and
 * own any required main-thread scheduling.
 * {@link #publish()} runs only after every participant applied and the protected active pointer
 * committed. Implementations should keep it to a bounded in-memory/provider swap and reserve
 * player/network output and prior ownership retirement for {@link #afterPublish()}, which runs
 * after every participant finalized and all durability checks passed. An unexpected publish
 * failure is compensated before the primary-thread barrier is released.
 */
public interface PreparedRuntimeMaterialization {
    String id();

    void apply() throws Exception;

    void publish() throws Exception;

    /** Waits for provider durability off the primary thread after publication. */
    default void awaitDurability() throws Exception {}

    /**
     * Final in-memory publication after all durability checks. Remain compensatable until every
     * participant finalizes; retire prior ownership only in the subsequent afterPublish callback.
     */
    default void finalizePublication() throws Exception {}


    default void afterPublish() throws Exception {}

    /** Releases a prepared participant that will never enter apply. */
    default void discard() throws Exception {}

    void compensate(
        RuntimeMaterializationContext previousContext,
        List<RuntimeResourceView> previousResources
    ) throws Exception;

    /** Waits for durable compensation off the primary thread. */
    default void awaitCompensationDurability() throws Exception {}
}
