package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderSnapshot;
import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import com.apeyron.theatron.api.permission.PermissionProviderUserPage;
import com.apeyron.theatron.api.permission.PermissionPlayerAction;
import com.apeyron.theatron.api.permission.PermissionPlayerActionResult;
import com.google.gson.JsonObject;

/** Makes successful provider mutations observable to already-loaded players before returning. */
final class RuntimeCoherentPermissionProvider implements PermissionProvider {
    private final PermissionProvider delegate;
    private final PermissionRuntimeCache cache;

    RuntimeCoherentPermissionProvider(PermissionProvider delegate, PermissionRuntimeCache cache) {
        this.delegate = java.util.Objects.requireNonNull(delegate);
        this.cache = java.util.Objects.requireNonNull(cache);
    }

    @Override public PermissionProviderStatus status() { return delegate.status(); }
    @Override public PermissionProviderSnapshot snapshot() throws Exception { return delegate.snapshot(); }
    @Override public PermissionProviderSnapshot snapshotFor(JsonObject desired) throws Exception {
        return delegate.snapshotFor(desired);
    }

    @Override public void apply(JsonObject desired) throws Exception {
        delegate.apply(desired);
        cache.invalidateAllLoaded();
    }

    @Override public void restore(PermissionProviderSnapshot before) throws Exception {
        delegate.restore(before);
        cache.invalidateAllLoaded();
    }

    @Override public PermissionProviderUserPage users(String snapshotId, String cursor, int limit) throws Exception {
        return delegate.users(snapshotId, cursor, limit);
    }

    @Override public void closeUserSnapshot(String snapshotId) throws Exception {
        delegate.closeUserSnapshot(snapshotId);
    }

    @Override public PermissionPlayerActionResult act(PermissionPlayerAction action) throws Exception {
        PermissionPlayerActionResult result = delegate.act(action);
        if (result.ok()) cache.invalidate(action.playerUuid());
        return result;
    }
}
