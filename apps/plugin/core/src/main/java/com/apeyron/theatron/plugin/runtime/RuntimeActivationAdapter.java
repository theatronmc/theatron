package com.apeyron.theatron.plugin.runtime;

/**
 * Provider-neutral bridge between a Runtime Snapshot and one concrete runtime module.
 *
 * <p>Preparation validates and builds all provider-specific work before the active pointer moves.
 * Implementations that need Paper APIs must schedule those calls explicitly; this interface is not
 * a Paper-main-thread contract.
 */
public interface RuntimeActivationAdapter {
    String id();

    PreparedRuntimeModule prepare(RuntimeSnapshot snapshot) throws Exception;
}
