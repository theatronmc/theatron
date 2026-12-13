package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProviderStatus;

final class LuckPermsCompatibility {
    static final String REQUIRED_API = "5.5";

    private LuckPermsCompatibility() {}

    static PermissionProviderStatus classify(
        boolean pluginPresent,
        boolean apiAvailable,
        String providerVersion,
        String apiVersion,
        boolean provisioned
    ) {
        if (!pluginPresent) {
            return status(PermissionProviderStatus.State.ABSENT, null, null,
                "LuckPerms is not installed");
        }
        if (!apiAvailable) {
            return status(PermissionProviderStatus.State.UNAVAILABLE, providerVersion, apiVersion,
                "LuckPerms is installed but its public API is unavailable");
        }
        if (!compatible(apiVersion)) {
            return status(PermissionProviderStatus.State.INCOMPATIBLE, providerVersion, apiVersion,
                "LuckPerms API " + value(apiVersion) + " is incompatible; Theatron requires "
                    + REQUIRED_API + " or newer within major version 5");
        }
        return status(
            provisioned
                ? PermissionProviderStatus.State.PROVISIONED_COMPATIBLE
                : PermissionProviderStatus.State.OPERATOR_COMPATIBLE,
            providerVersion,
            apiVersion,
            null);
    }

    static boolean compatible(String version) {
        if (version == null) return false;
        String[] parts = version.split("\\.");
        if (parts.length < 2) return false;
        try {
            return Integer.parseInt(parts[0]) == 5 && Integer.parseInt(parts[1]) >= 5;
        } catch (NumberFormatException ignored) {
            return false;
        }
    }

    private static PermissionProviderStatus status(
        PermissionProviderStatus.State state,
        String providerVersion,
        String apiVersion,
        String reason
    ) {
        return new PermissionProviderStatus(state, providerVersion, apiVersion, REQUIRED_API, reason);
    }

    private static String value(String value) {
        return value == null || value.isBlank() ? "unknown" : value;
    }
}
