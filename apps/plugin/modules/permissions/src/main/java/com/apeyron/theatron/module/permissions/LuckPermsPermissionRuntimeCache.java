package com.apeyron.theatron.module.permissions;

import net.luckperms.api.model.user.User;
import net.luckperms.api.model.user.UserManager;

import java.util.UUID;
import java.util.Set;
import java.util.stream.Collectors;

/** LuckPerms implementation of the provider-neutral runtime cache boundary. */
final class LuckPermsPermissionRuntimeCache implements PermissionRuntimeCache {
    private final UserManager users;

    LuckPermsPermissionRuntimeCache(UserManager users) {
        this.users = java.util.Objects.requireNonNull(users);
    }

    @Override public void invalidateAllLoaded() {
        users.getLoadedUsers().forEach(user -> user.getCachedData().invalidate());
    }

    @Override public void invalidate(UUID playerId) {
        User user = users.getUser(playerId);
        if (user != null) user.getCachedData().invalidate();
    }

    @Override public Set<String> effectiveProviderGroups(UUID playerId) {
        User user = users.getUser(playerId);
        if (user == null) return null;
        return user.getInheritedGroups(user.getQueryOptions()).stream()
            .map(group -> group.getName())
            .collect(Collectors.toUnmodifiableSet());
    }
}
