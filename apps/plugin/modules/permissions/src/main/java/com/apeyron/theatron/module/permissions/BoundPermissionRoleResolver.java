package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionRoleResolver;

import java.util.Set;
import java.util.UUID;

final class BoundPermissionRoleResolver implements PermissionRoleResolver {
    private final PermissionRuntimeCache cache;
    private final PermissionBindingStore bindings;

    BoundPermissionRoleResolver(PermissionRuntimeCache cache, PermissionBindingStore bindings) {
        this.cache = java.util.Objects.requireNonNull(cache);
        this.bindings = java.util.Objects.requireNonNull(bindings);
    }

    @Override
    public Result resolve(UUID playerId) {
        Set<String> providerGroups = cache.effectiveProviderGroups(playerId);
        return providerGroups == null
            ? Result.unavailable()
            : Result.available(bindings.roleIdsForProviderKeys(providerGroups));
    }
}
