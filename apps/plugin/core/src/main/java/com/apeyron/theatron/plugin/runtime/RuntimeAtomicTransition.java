package com.apeyron.theatron.plugin.runtime;

import com.apeyron.theatron.api.MainThreadCall.CheckedRunnable;

/** Orders provider publication, durability, compensatable finalization and failure recovery. */
@FunctionalInterface
public interface RuntimeAtomicTransition {
    void execute(
        CheckedRunnable apply,
        CheckedRunnable commit,
        CheckedRunnable publish,
        CheckedRunnable awaitDurability,
        CheckedRunnable finalizePublication,
        CheckedRunnable compensate,
        CheckedRunnable awaitCompensationDurability
    ) throws Exception;

    /** Admission may outlive a notice or installation identity; visible phases retain its owner. */
    default RuntimeAtomicTransition owned(java.util.function.BooleanSupplier stillCurrent) {
        return (apply, commit, publish, durability, finalize, compensate, compensationDurability) -> execute(
            () -> { requireOwner(stillCurrent); apply.run(); },
            () -> { requireOwner(stillCurrent); commit.run(); },
            () -> { requireOwner(stillCurrent); publish.run(); }, durability,
            () -> { requireOwner(stillCurrent); finalize.run(); }, compensate, compensationDurability);
    }

    private static void requireOwner(java.util.function.BooleanSupplier owner) {
        if (!owner.getAsBoolean()) throw new java.util.concurrent.CancellationException("Runtime activation was superseded");
    }

    static RuntimeAtomicTransition direct() {
        return (apply, commit, publish, awaitDurability, finalizePublication, compensate, awaitCompensationDurability) -> {
            try {
                apply.run();
                commit.run();
                publish.run();
                awaitDurability.run();
                finalizePublication.run();
            } catch (Throwable failure) {
                try { compensate.run(); }
                catch (Throwable compensation) { failure.addSuppressed(compensation); }
                try { awaitCompensationDurability.run(); }
                catch (Throwable compensation) { failure.addSuppressed(compensation); }
                if (failure instanceof Exception exception) throw exception;
                if (failure instanceof Error error) throw error;
                throw new RuntimeException(failure);
            }
        };
    }
}
