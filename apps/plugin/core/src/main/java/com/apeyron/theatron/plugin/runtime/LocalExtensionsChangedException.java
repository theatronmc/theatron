package com.apeyron.theatron.plugin.runtime;

/** A publication's local code changed before its staged programs became authoritative. */
public final class LocalExtensionsChangedException extends Exception {
    public LocalExtensionsChangedException() {
        super("Local extensions changed during publication");
    }
}
