package com.apeyron.theatron.api.files;

import java.util.Locale;

/** Why a Server File Change did, or would, not apply; {@link #APPLIED} when it did. */
public enum ChangeOutcome {
    APPLIED, CONFLICT, NOT_FOUND, DENIED, EXISTS, MASKED, INVALID, FAILED;

    public String wire() {
        return name().toLowerCase(Locale.ROOT);
    }
}
