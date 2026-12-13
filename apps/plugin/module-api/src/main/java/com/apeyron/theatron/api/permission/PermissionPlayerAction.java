package com.apeyron.theatron.api.permission;

import java.util.UUID;

public record PermissionPlayerAction(UUID playerUuid, Type type, String providerKey) {
    public enum Type { ASSIGN, REMOVE, PROMOTE, DEMOTE }
}
