package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/**
 * A shaped strike with an explicit, bounded self-dash. Separate capability keeps existing
 * entity-strikes 1.1 providers and cached Combat releases compatible; no ability-name inference.
 * World owns movement admission and applies ordinary collision and player-lifecycle rules.
 */
public interface WorldEntityDashStrikesContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<WorldEntityDashStrikesContract> CAPABILITY = new Capability<>("theatron:entity-dash-strikes", WorldEntityDashStrikesContract.class);
    double MAX_DASH_SPEED = 2;

    /** Speed in blocks per tick along the caster's view; zero preserves a stationary strike. */
    record Request(WorldEntityStrikesContract.Strike strike, double dashSpeed) implements EffectRequest {
        public Request {
            Objects.requireNonNull(strike, "strike");
            if (!Double.isFinite(dashSpeed) || dashSpeed < 0 || dashSpeed > MAX_DASH_SPEED)
                throw new IllegalArgumentException("Dash speed must be finite and between 0 and 2");
        }
        @Override public UUID playerId() { return strike.playerId(); }
    }

    EffectOperation<WorldEntityStrikesContract.Struck> strike(Request request);
}
