package com.apeyron.theatron.api.region;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.RuntimeResourceReference;
import com.apeyron.theatron.api.world.BlockPosition;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;

/** Regions-owned gameplay observations. No native provider or Paper objects escape. */
public interface RegionEventsContract {
    String VERSION = "1.0.0";
    Capability<RegionEventsContract> CAPABILITY =
        new Capability<>("theatron:region-events", RegionEventsContract.class);

    /** Server-thread subscription to an exact publication reference; does not replay current occupancy. */
    Registration subscribe(Kind kind, RuntimeResourceReference region, Consumer<Occurrence> listener);

    enum Kind { ENTER, EXIT }

    /** Position is the observed destination, including for exits caused by changing worlds. */
    record Occurrence(Kind kind, UUID playerId, RuntimeResourceReference region, BlockPosition position) {
        public Occurrence {
            Objects.requireNonNull(kind, "kind");
            Objects.requireNonNull(playerId, "playerId");
            Objects.requireNonNull(region, "region");
            Objects.requireNonNull(position, "position");
            if (!RegionReadContract.REGION_KIND.equals(region.kind()))
                throw new IllegalArgumentException("A Region resource reference is required");
        }
    }
}
