package com.apeyron.theatron.api.permission;

import com.google.gson.JsonArray;

/** One bounded provider-user page. Cursor is opaque to the Engine. */
public record PermissionProviderUserPage(JsonArray users, String nextCursor, int total, boolean complete) {
    public PermissionProviderUserPage {
        users = users.deepCopy();
        if (total < 0) throw new IllegalArgumentException("total");
    }
    @Override public JsonArray users() { return users.deepCopy(); }
}
