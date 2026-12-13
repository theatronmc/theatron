package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.region.RegionProvider;

import java.util.Set;
import java.util.UUID;

/** One decision seam for every actor-controlled Region action. */
interface RegionAuthorization {
    Result authorize(
        UUID actorId,
        RegionPolicy.StateRule action,
        RegionProvider.Position target,
        Set<String> regionKeys
    );

    default Result authorize(UUID actorId, RegionPolicy.StateRule action, RegionProvider.Position target) {
        return authorize(actorId, action, target, null);
    }

    enum Decision { ALLOW, DENY }
    enum Reason {
        UNRESTRICTED,
        ROLE_ALLOWED,
        ROLE_NOT_ALLOWED,
        NOBODY_ALLOWED,
        NATIVE_DENIED,
        NATIVE_PROVIDER_UNAVAILABLE,
        PERMISSION_PROVIDER_UNAVAILABLE
    }

    record Result(Decision decision, Reason reason, String regionKey, RegionPolicy.StateRule action) {
        static Result allow(Reason reason, String regionKey) {
            return new Result(Decision.ALLOW, reason, regionKey, null);
        }

        static Result deny(Reason reason, String regionKey) {
            return new Result(Decision.DENY, reason, regionKey, null);
        }

        static Result allow(Reason reason, String regionKey, RegionPolicy.StateRule action) {
            return new Result(Decision.ALLOW, reason, regionKey, action);
        }

        static Result deny(Reason reason, String regionKey, RegionPolicy.StateRule action) {
            return new Result(Decision.DENY, reason, regionKey, action);
        }
    }
}
