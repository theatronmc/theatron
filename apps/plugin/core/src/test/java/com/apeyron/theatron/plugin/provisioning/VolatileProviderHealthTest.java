package com.apeyron.theatron.plugin.provisioning;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

final class VolatileProviderHealthTest {
    @Test
    void aRetiredConnectionCannotRepopulateEvidenceAfterReplacement() {
        VolatileProviderHealth<String> health = new VolatileProviderHealth<>();
        long retired = health.beginConnection();
        assertTrue(health.replace(retired, List.of("old")));

        long active = health.beginConnection();
        assertEquals(List.of(), health.snapshot());
        assertTrue(!health.replace(retired, List.of("stale")));
        assertTrue(health.replace(active, List.of("current")));

        assertEquals(List.of("current"), health.snapshot());
    }

    @Test
    void disconnectClearsOnlyTheConnectionThatStillOwnsTheEvidence() {
        VolatileProviderHealth<String> health = new VolatileProviderHealth<>();
        long retired = health.beginConnection();
        long active = health.beginConnection();
        health.replace(active, List.of("current"));

        assertTrue(!health.clear(retired));
        assertEquals(List.of("current"), health.snapshot());
        assertTrue(health.clear(active));
        assertEquals(List.of(), health.snapshot());
    }
}
