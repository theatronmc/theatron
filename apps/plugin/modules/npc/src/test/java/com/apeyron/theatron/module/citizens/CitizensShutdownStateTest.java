package com.apeyron.theatron.module.citizens;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

final class CitizensShutdownStateTest {
    @Test
    void allowsCitizensCleanupOnlyOnceWhileTheProviderIsAvailable() {
        var state = new CitizensShutdownState(() -> true);

        assertEquals(CitizensShutdownState.Decision.ACTIVE_PROVIDER, state.begin());
        assertEquals(CitizensShutdownState.Decision.ALREADY_CLOSED, state.begin());
    }

    @Test
    void selectsApiFreeCleanupOnlyOnceAfterCitizensIsUnavailable() {
        var state = new CitizensShutdownState(() -> false);

        assertEquals(CitizensShutdownState.Decision.PROVIDER_UNAVAILABLE, state.begin());
        assertEquals(CitizensShutdownState.Decision.ALREADY_CLOSED, state.begin());
    }
}
