package com.apeyron.theatron.module.permissions;

import java.util.UUID;
import java.util.Set;

/** Provider-owned runtime cache boundary; persistence details never cross this port. */
interface PermissionRuntimeCache {
    void invalidateAllLoaded();
    void invalidate(UUID playerId);
    default Set<String> effectiveProviderGroups(UUID playerId) { return null; }
}
