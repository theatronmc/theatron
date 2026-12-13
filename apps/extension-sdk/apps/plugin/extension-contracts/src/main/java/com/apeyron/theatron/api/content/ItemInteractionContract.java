package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Admit one physical Item observation using only the active Item's published binding policy. */
public interface ItemInteractionContract extends AtMostOnceModuleContract {
    /** 2.1 guarantees selector-aware routing and consumption of the observed physical hand. */
    String VERSION = "2.1.0";
    Capability<ItemInteractionContract> CAPABILITY = new Capability<>("theatron:item-interactions", ItemInteractionContract.class);

    /** ADMITTED commits consumption/cooldown; later program failure never implies refund or retry. */
    EffectOperation<Result> submit(Request request);

    enum Result { ADMITTED, STALE_SOURCE, MISSING_BINDING, REPLAY, COOLDOWN, PERMISSION, INCOMPATIBLE, LIMIT }

    record Request(UUID playerId, RuntimeResourceReference item, String bindingId, UUID sourceId) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId"); Objects.requireNonNull(item, "item");
            Objects.requireNonNull(bindingId, "bindingId"); Objects.requireNonNull(sourceId, "sourceId");
            if (!ItemReadContract.ITEM_KIND.equals(item.kind()) || !bindingId.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}"))
                throw new IllegalArgumentException("A typed Item and stable binding identity are required");
        }
    }
}
