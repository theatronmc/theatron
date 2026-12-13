package com.apeyron.theatron.plugin.runtime;

import java.util.function.BooleanSupplier;

public final class RuntimeThreadGuards {

    private static volatile BooleanSupplier mainThreadDetector = () -> false;

    private RuntimeThreadGuards() {}

    public static void assertNotMainThread(String work) {
        if (mainThreadDetector.getAsBoolean()) {
            throw new IllegalStateException("Runtime protetto: " + work + " non può girare sul main thread.");
        }
    }

    static void setMainThreadDetectorForTests(BooleanSupplier detector) {
        mainThreadDetector = detector == null ? () -> false : detector;
    }
}
