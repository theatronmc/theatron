package com.apeyron.theatron.api.runtime;

/** Temporary provider/admission absence during inert preparation, never a successful activation. */
public final class RuntimePreparationDeferredException extends Exception {
    public RuntimePreparationDeferredException(String message) { super(message); }
}
