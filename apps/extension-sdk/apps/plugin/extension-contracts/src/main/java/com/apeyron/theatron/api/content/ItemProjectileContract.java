package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Launch an explicitly attributed Item projectile, independent of the player's current hand. */
public interface ItemProjectileContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemProjectileContract> CAPABILITY = new Capability<>("theatron:item-projectiles", ItemProjectileContract.class);

    EffectOperation<Result> launch(Request request);

    /** DISPATCHED confirms a live launch, not a future hit or damage outcome. */
    enum Result { DISPATCHED, PLAYER_UNAVAILABLE, ITEM_UNAVAILABLE, LIMIT, LAUNCH_REJECTED }

    record Request(UUID playerId, RuntimeResourceReference item, String projectile, double velocity) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(item, "item");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind())) throw new IllegalArgumentException("Typed Item required");
            if (projectile == null || !projectile.matches("minecraft:[a-z0-9_]{1,64}"))
                throw new IllegalArgumentException("Minecraft projectile key required");
            if (!Double.isFinite(velocity) || velocity < 0.05 || velocity > 8)
                throw new IllegalArgumentException("Projectile velocity must be finite and between 0.05 and 8");
        }
    }
}
