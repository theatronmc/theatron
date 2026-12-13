package com.apeyron.theatron.api.region;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

public interface RuntimeRegionRuntime {
    Capability<RuntimeRegionRuntime> CAPABILITY =
        new Capability<>("theatron:regions", RuntimeRegionRuntime.class);

    void replaceAll(List<RuntimeRegion> regions);

    List<RuntimeRegion> snapshot();

    /** Managed authored keys at a block position, resolved by the feature's provider authority. */
    default List<String> containing(RegionProvider.Position position) { return List.of(); }

    /** One shared transition stream for Region behavior and Scoped Flow. */
    default Registration onMembership(Consumer<MembershipTransition> listener) { return () -> {}; }

    /** Observation includes movement, joining and respawning; other causes are lifecycle state only. */
    enum MembershipCause { OBSERVATION, BASELINE, REPLACEMENT, DEATH, DISCONNECT, WORLD_UNLOAD, SHUTDOWN }

    record MembershipTransition(
        UUID playerId,
        RegionProvider.Position position,
        Set<String> current,
        Set<String> entered,
        Set<String> exited,
        MembershipCause cause
    ) {
        public boolean isGameplay() { return cause == MembershipCause.OBSERVATION; }

        public MembershipTransition {
            java.util.Objects.requireNonNull(cause, "membership cause");
            current = Set.copyOf(current);
            entered = Set.copyOf(entered);
            exited = Set.copyOf(exited);
        }
    }
}
