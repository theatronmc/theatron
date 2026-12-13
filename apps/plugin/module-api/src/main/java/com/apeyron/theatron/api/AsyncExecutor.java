package com.apeyron.theatron.api;

/** Kernel-owned asynchronous executor; modules do not create unmanaged threads. */
public interface AsyncExecutor {
    void execute(Runnable task);
}
