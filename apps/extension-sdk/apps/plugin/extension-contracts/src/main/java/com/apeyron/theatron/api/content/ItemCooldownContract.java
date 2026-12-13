package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;

/** Set an Item's volatile named cooldown; separate from observed-interaction admission. */
public interface ItemCooldownContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemCooldownContract> CAPABILITY = new Capability<>("theatron:item-cooldowns", ItemCooldownContract.class);

    /** Replaces the deadline with current wall-clock milliseconds plus ticks * 50. */
    EffectOperation<Result> setCooldown(Request request);

    enum Result { APPLIED, PLAYER_UNAVAILABLE, ITEM_UNAVAILABLE }

    record Request(ItemCooldownKey key, int ticks) implements EffectRequest {
        public Request {
            Objects.requireNonNull(key, "key");
            if (ticks < 1 || ticks > 1_728_000) throw new IllegalArgumentException("Cooldown ticks out of range");
        }
        @Override public java.util.UUID playerId() { return key.playerId(); }
    }
}
