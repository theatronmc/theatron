package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.region.RuntimeRegionRuntime;

import java.util.UUID;

final class QuestRegionCapabilityBinding {
    private QuestRegionCapabilityBinding() {}

    static Registration bind(CapabilityRegistry capabilities, RegionEntryHandler handler) {
        return CapabilitySubscriptionBinding.bind(capabilities, RuntimeRegionRuntime.CAPABILITY,
            regions -> regions.onMembership(transition -> {
                if (!transition.isGameplay()) return;
                transition.entered().forEach(regionKey ->
                    handler.entered(transition.playerId(), regionKey,
                        "region-entry:" + transition.playerId() + ":" + regionKey + ":" + System.nanoTime()));
            }));
    }

    @FunctionalInterface
    interface RegionEntryHandler {
        void entered(UUID playerId, String regionKey, String causationId);
    }
}
