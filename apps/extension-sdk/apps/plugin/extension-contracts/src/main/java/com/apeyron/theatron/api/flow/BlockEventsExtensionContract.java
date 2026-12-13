package com.apeyron.theatron.api.flow;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Flow-owned observation of uncancelled block events. No Paper objects escape this contract. */
public interface BlockEventsExtensionContract {
    String VERSION = "2.1.0";
    Capability<BlockEventsExtensionContract> CAPABILITY =
        new Capability<>("theatron:block-events", BlockEventsExtensionContract.class);

    /** Subscribe on the server thread; close the returned registration on that thread. */
    Registration subscribe(Kind kind, Consumer<Occurrence> listener);

    enum Kind { BREAK, PLACE, LEFT_CLICK, RIGHT_CLICK }

    /** Immutable event-time values; observing a placement is not a durable effect receipt. */
    record Occurrence(Kind kind, UUID playerId, String blockKey, com.apeyron.theatron.api.world.BlockPosition position) {
        private static final Pattern KEY = Pattern.compile("[a-z0-9._-]+:[a-z0-9/._-]+");
        public Occurrence {
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(position, "position");
            Objects.requireNonNull(playerId, "playerId");
            if (blockKey == null || blockKey.length() > 256 || !KEY.matcher(blockKey).matches()) {
                throw new IllegalArgumentException("A bounded namespaced block key is required");
            }
        }
    }
}
