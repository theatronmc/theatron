package com.apeyron.theatron.api.permission;

import com.apeyron.theatron.api.Capability;

import java.util.Set;
import java.util.UUID;

/** Provider-neutral, local lookup of an online actor's effective Theatron role identities. */
public interface PermissionRoleResolver {
    Capability<PermissionRoleResolver> CAPABILITY =
        new Capability<>("theatron:permission-role-resolver", PermissionRoleResolver.class);

    Result resolve(UUID playerId);

    enum Availability { AVAILABLE, UNAVAILABLE }

    record Result(Availability availability, Set<String> roleIds) {
        public Result {
            availability = availability == null ? Availability.UNAVAILABLE : availability;
            roleIds = Set.copyOf(roleIds == null ? Set.of() : roleIds);
        }

        public static Result available(Set<String> roleIds) {
            return new Result(Availability.AVAILABLE, roleIds);
        }

        public static Result unavailable() {
            return new Result(Availability.UNAVAILABLE, Set.of());
        }
    }
}
