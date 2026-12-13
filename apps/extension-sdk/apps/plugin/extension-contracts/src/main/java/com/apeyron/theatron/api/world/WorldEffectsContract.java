package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Spatial effects use the captured location; the attributed player need not remain online. */
public interface WorldEffectsContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<WorldEffectsContract> CAPABILITY = new Capability<>("theatron:world-effects", WorldEffectsContract.class);
    enum Result { APPLIED, REJECTED }
    sealed interface Request extends EffectRequest permits Lightning, Particles { WorldLocation location(); }
    record Lightning(UUID playerId, WorldLocation location) implements Request {
        public Lightning { Objects.requireNonNull(location); }
    }
    record Particles(UUID playerId, WorldLocation location, String particle, int count) implements Request {
        public Particles {
            Objects.requireNonNull(location);
            if (particle == null || !particle.matches("[a-zA-Z0-9_]{1,128}") || count < 1 || count > 4096)
                throw new IllegalArgumentException("Invalid particle effect");
        }
    }
    EffectOperation<Result> submit(Request request);
}
