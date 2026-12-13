package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.extensions.sdk.runtime.AtMostOnceModuleContract;
import com.apeyron.theatron.extensions.sdk.runtime.EffectOperation;
import com.apeyron.theatron.extensions.sdk.runtime.EffectRequest;
import java.util.Objects;
import java.util.UUID;

/** Conditional moves against one open physical container session, distinct from the player-inventory effects. */
public interface ItemContainerContract extends AtMostOnceModuleContract {
    String VERSION = "1.0.0";
    Capability<ItemContainerContract> CAPABILITY =
        new Capability<>("theatron:item-containers", ItemContainerContract.class);

    enum Result { APPLIED, NO_SESSION, SLOT_UNAVAILABLE, INSUFFICIENT, LIMIT, STALE }

    /** Which side of the open view a slot belongs to; a container slot is bounded by its own size. */
    enum Side { CONTAINER, PLAYER }

    record ContainerSlot(Side side, int index) {
        public ContainerSlot {
            Objects.requireNonNull(side, "side");
            if (index < 0 || index > 53) throw new IllegalArgumentException("ContainerSlot index must be between 0 and 53");
        }
    }

    /**
     * A move is decided and committed under one authority. {@code expectedRevision} is the revision the
     * caller read; a session that moved on since refuses with STALE rather than applying against
     * state the caller never saw.
     */
    record Request(UUID playerId, ContainerSlot from, ContainerSlot to, int amount, long expectedRevision) implements EffectRequest {
        public Request {
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(from, "from"); Objects.requireNonNull(to, "to");
            if (from.equals(to)) throw new IllegalArgumentException("A move needs two distinct slots");
            if (amount < 1 || amount > 64) throw new IllegalArgumentException("Move amount must be between 1 and 64");
            if (expectedRevision < 0) throw new IllegalArgumentException("Expected revision must not be negative");
        }
    }

    /** APPLIED commits the whole move; every other result commits nothing at all. */
    EffectOperation<Result> move(Request request);
}
