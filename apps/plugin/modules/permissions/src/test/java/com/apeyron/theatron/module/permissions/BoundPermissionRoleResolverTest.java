package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionRoleResolver;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class BoundPermissionRoleResolverTest {
    @Test
    void translatesEffectiveProviderGroupsAndReportsUnavailablePlayers() throws Exception {
        PermissionBindingStore bindings = new PermissionBindingStore();
        bindings.promoteApplied(desired(), "deployment", "fingerprint");
        UUID online = UUID.fromString("00000000-0000-0000-0000-000000000101");
        PermissionRuntimeCache cache = new PermissionRuntimeCache() {
            @Override public void invalidateAllLoaded() {}
            @Override public void invalidate(UUID playerId) {}
            @Override public Set<String> effectiveProviderGroups(UUID playerId) {
                return playerId.equals(online) ? Set.of("moderator", "inherited-staff") : null;
            }
        };
        PermissionRoleResolver resolver = new BoundPermissionRoleResolver(cache, bindings);

        assertEquals(Set.of("role-moderator"), resolver.resolve(online).roleIds());
        assertEquals(PermissionRoleResolver.Availability.AVAILABLE,
            resolver.resolve(online).availability());
        assertEquals(PermissionRoleResolver.Availability.UNAVAILABLE,
            resolver.resolve(UUID.randomUUID()).availability());
    }

    private static JsonObject desired() {
        JsonObject desired = new JsonObject();
        JsonObject role = new JsonObject();
        role.addProperty("id", "role-moderator");
        role.addProperty("providerKey", "moderator");
        JsonArray roles = new JsonArray();
        roles.add(role);
        desired.add("roles", roles);
        desired.add("tracks", new JsonArray());
        return desired;
    }
}
