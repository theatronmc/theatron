package com.apeyron.theatron.api;

/** Main-thread scheduler whose returned handles belong to the module ledger. */
public interface MainThread {
    void execute(Runnable task);
    Registration later(long delayTicks, Runnable task);
    Registration repeating(long delayTicks, long periodTicks, Runnable task);
}
