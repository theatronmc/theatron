package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class LuckPermsCompatibilityTest {
    @Test
    void distinguishesAbsentApiUnavailableAndIncompatibleProviders() {
        assertEquals(PermissionProviderStatus.State.ABSENT,
            LuckPermsCompatibility.classify(false, false, null, null, false).state());
        assertEquals(PermissionProviderStatus.State.UNAVAILABLE,
            LuckPermsCompatibility.classify(true, false, "5.5.53", null, false).state());

        PermissionProviderStatus incompatible =
            LuckPermsCompatibility.classify(true, true, "5.4.151", "5.4", false);
        assertEquals(PermissionProviderStatus.State.INCOMPATIBLE, incompatible.state());
        assertEquals("5.4.151", incompatible.providerVersion());
        assertEquals("5.5", incompatible.requiredApiVersion());
        assertFalse(incompatible.available());
    }

    @Test
    void distinguishesOperatorAndTheatronProvisionedCompatibleProviders() {
        PermissionProviderStatus operator =
            LuckPermsCompatibility.classify(true, true, "5.5.53", "5.5", false);
        PermissionProviderStatus provisioned =
            LuckPermsCompatibility.classify(true, true, "5.5.53", "5.5", true);

        assertEquals(PermissionProviderStatus.State.OPERATOR_COMPATIBLE, operator.state());
        assertEquals(PermissionProviderStatus.State.PROVISIONED_COMPATIBLE, provisioned.state());
        assertTrue(operator.available());
        assertTrue(provisioned.available());
    }

    @Test
    void newerMinorApiRemainsCompatibleButAnotherMajorDoesNot() {
        assertTrue(LuckPermsCompatibility.classify(true, true, "5.6.1", "5.6", false).available());
        assertFalse(LuckPermsCompatibility.classify(true, true, "6.0.0", "6.0", false).available());
        assertFalse(LuckPermsCompatibility.classify(true, true, "broken", "not-a-version", false).available());
    }
}
