package com.apeyron.theatron.plugin;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

final class ProtectedRuntimeEligibilityTest {
    @Test
    void advisoriesAndFeatureScopedDegradationDoNotBlockSiblingRuntimeDelivery() {
        assertTrue(TheatronPlugin.protectedRuntimeEligible(false, "ready", false));
        assertTrue(TheatronPlugin.protectedRuntimeEligible(false, "ready-with-advisories", false));
        assertTrue(TheatronPlugin.protectedRuntimeEligible(false, "degraded", false));
        assertTrue(TheatronPlugin.protectedRuntimeEligible(true, "installing", false));
    }

    @Test
    void unresolvedOrFailedInstallationStillBlocksProtectedDelivery() {
        assertFalse(TheatronPlugin.protectedRuntimeEligible(false, "installing", false));
        assertFalse(TheatronPlugin.protectedRuntimeEligible(false, "restart-required", false));
        assertFalse(TheatronPlugin.protectedRuntimeEligible(false, "failed", false));
    }
    @Test void aStagedKernelNeverCountsAsTheRunningDistribution() {
        assertFalse(TheatronPlugin.protectedRuntimeEligible(false, "ready", true));
        assertFalse(TheatronPlugin.protectedRuntimeEligible(false, "ready-with-advisories", true));
        assertTrue(TheatronPlugin.protectedRuntimeEligible(true, "ready", true));
    }

    @Test void aLocalCheckoutWaitsOnlyForProvidersAwaitingARestart() {
        assertFalse(TheatronPlugin.protectedRuntimeEligible(true, "restart-required", false));
    }

}
