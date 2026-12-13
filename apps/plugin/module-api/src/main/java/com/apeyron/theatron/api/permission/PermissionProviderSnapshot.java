package com.apeyron.theatron.api.permission;

import com.google.gson.JsonObject;

/** Detached, bounded provider state used for drift checks and compensation. */
public record PermissionProviderSnapshot(String fingerprint, JsonObject state) {
    public PermissionProviderSnapshot {
        if (fingerprint == null || fingerprint.isBlank()) throw new IllegalArgumentException("fingerprint");
        if (state == null) throw new IllegalArgumentException("state");
        state = state.deepCopy();
    }

    @Override public JsonObject state() { return state.deepCopy(); }
}
