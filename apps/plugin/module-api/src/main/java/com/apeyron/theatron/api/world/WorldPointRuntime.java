package com.apeyron.theatron.api.world;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.Registration;

import java.util.List;
import java.util.function.Consumer;

public interface WorldPointRuntime {
    Capability<WorldPointRuntime> CAPABILITY =
        new Capability<>("theatron:world-points", WorldPointRuntime.class);

    void replaceAll(List<WorldPoint> points);

    List<WorldPoint> snapshot();

    default Registration onMembership(int radius, Consumer<WorldPointMembershipTransition> listener) {
        return () -> {};
    }
}
