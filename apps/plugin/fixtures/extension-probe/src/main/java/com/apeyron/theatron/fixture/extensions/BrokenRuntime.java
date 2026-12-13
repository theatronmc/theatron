package com.apeyron.theatron.fixture.extensions;

import com.apeyron.theatron.extensions.sdk.runtime.EntryRegistrar;
import com.apeyron.theatron.extensions.sdk.runtime.RuntimeExtension;

/** Test-only payload, copied from this fixture JAR into deliberate failure artifacts. */
public final class BrokenRuntime implements RuntimeExtension {
    public BrokenRuntime() {
        System.out.println("FIXTURE_EXTENSION_CONSTRUCTOR_ENTERED");
        throw new IllegalStateException("FIXTURE_EXTENSION_CONSTRUCTOR_FAILURE");
    }
    @Override public void register(EntryRegistrar entries) { }
}
