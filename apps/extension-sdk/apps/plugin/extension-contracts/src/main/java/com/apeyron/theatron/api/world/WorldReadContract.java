package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.ReadOnlyModuleContract;
import java.util.Optional;
import java.util.UUID;

/** Memory-only location reads. No chunk loading, retained Paper handles or world mutation. */
public interface WorldReadContract extends ReadOnlyModuleContract {
    String VERSION = "1.0.0";
    Capability<WorldReadContract> CAPABILITY = new Capability<>("theatron:world-queries", WorldReadContract.class);

    /** Empty means the player is unavailable; it is never substituted with world spawn. */
    Optional<WorldLocation> playerLocation(UUID playerId);
}
