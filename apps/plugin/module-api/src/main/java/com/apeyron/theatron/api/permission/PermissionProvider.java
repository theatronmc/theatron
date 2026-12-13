package com.apeyron.theatron.api.permission;

import com.apeyron.theatron.api.Capability;
import com.google.gson.JsonObject;

/** Provider-neutral local permission capability. Runtime permission checks remain provider-owned. */
public interface PermissionProvider {
    Capability<PermissionProvider> CAPABILITY = new Capability<>("permissions", PermissionProvider.class);

    PermissionProviderStatus status();

    /** Captures a detached structural before-image. Never includes storage configuration. */
    PermissionProviderSnapshot snapshot() throws Exception;
    default PermissionProviderSnapshot snapshotFor(JsonObject desired) throws Exception { return snapshot(); }

    /** Applies exact managed deltas represented by provider-neutral desired state. */
    void apply(JsonObject desired) throws Exception;

    /** Restores a previously captured snapshot; implementations must make retries idempotent. */
    void restore(PermissionProviderSnapshot before) throws Exception;

    PermissionProviderUserPage users(String snapshotId, String cursor, int limit) throws Exception;

    /** Releases a durable paging snapshot only after the engine acknowledges completion. */
    default void closeUserSnapshot(String snapshotId) throws Exception {}

    PermissionPlayerActionResult act(PermissionPlayerAction action) throws Exception;
}
