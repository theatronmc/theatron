package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/**
 * Consume or recharge one Item's bounded, instance-local charge count. Guarded by the same
 * module-issued sourceId an admitted interaction already carries; never accepts an arbitrary PDC
 * write. Reuses ItemInteractionAdmission's existing source/generation staleness authority instead
 * of a second tracking structure.
 */
public interface ItemChargeContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemChargeContract> CAPABILITY = new Capability<>("theatron:item-charges", ItemChargeContract.class);

    /** A negative delta consumes; a positive delta recharges, clamped at the instance maximum. */
    EffectOperation<Result> mutate(Request request);

    enum Result { APPLIED, DENIED, STALE, INSUFFICIENT, INCOMPATIBLE }

    record Request(UUID playerId, RuntimeResourceReference item, UUID sourceId, int delta) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(sourceId, "sourceId");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind()))
                throw new IllegalArgumentException("A typed Item is required");
            if (delta == 0 || delta < -1_000_000 || delta > 1_000_000)
                throw new IllegalArgumentException("Charge delta must be a nonzero bounded change");
        }
    }
}
