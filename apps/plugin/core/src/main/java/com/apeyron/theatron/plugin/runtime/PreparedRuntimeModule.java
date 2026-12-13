package com.apeyron.theatron.plugin.runtime;

/**
 * Runtime module prepared from one immutable snapshot.
 *
 * <p>{@link #apply()} stages private provider state without changing the public projection.
 * {@link #publish()} makes that state live only after every participant staged successfully and
 * the protected active pointer committed. The coordinator considers the module
 * compensation-eligible before invoking apply, so implementations must make
 * {@link #compensate(RuntimeSnapshot)} safe after zero, some or all stage operations. Compensation
 * must be idempotent. The previous snapshot is available so the module can restore the old visible
 * state instead of only deleting new state.
 */
public interface PreparedRuntimeModule {
    String id();

    void apply() throws Exception;

    /** Publishes the fully staged participant after the durable active pointer has committed. */
    void publish() throws Exception;

    /** Waits for provider persistence; the activation coordinator calls this off-thread. */
    default void awaitDurability() throws Exception {}

    /**
     * Final in-memory publication after all durability checks. Remain compensatable until every
     * participant finalizes; retire prior ownership only in the subsequent afterPublish callback.
     */
    default void finalizePublication() throws Exception {}


    /** Performs best-effort external refresh after every participant is durably published. */
    default void afterPublish() throws Exception {}

    /** Releases preparation-only ownership when another participant cannot prepare. */
    default void discard() throws Exception {}

    void compensate(RuntimeSnapshot previousSnapshot) throws Exception;

    default void awaitCompensationDurability() throws Exception {}
}
