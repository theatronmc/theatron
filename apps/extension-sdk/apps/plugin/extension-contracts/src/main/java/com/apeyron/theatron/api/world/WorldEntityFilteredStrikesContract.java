package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/** Additive shaped-strike capability that can leave one directly hit entity to vanilla melee. */
public interface WorldEntityFilteredStrikesContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<WorldEntityFilteredStrikesContract> CAPABILITY =
        new Capability<>("theatron:entity-filtered-strikes", WorldEntityFilteredStrikesContract.class);

    record Request(WorldEntityStrikesContract.Strike strike, Optional<UUID> excludedTarget) implements EffectRequest {
        public Request {
            Objects.requireNonNull(strike, "strike");
            Objects.requireNonNull(excludedTarget, "excludedTarget");
        }
        @Override public UUID playerId() { return strike.playerId(); }
    }

    EffectOperation<WorldEntityStrikesContract.Struck> strike(Request request);
}
