package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.CapabilityRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.WorldPointRuntime;

import java.util.UUID;

final class QuestPointCapabilityBinding {
    private static final int QUEST_POI_RADIUS = 4;
    private QuestPointCapabilityBinding() {}

    static Registration bind(CapabilityRegistry capabilities, PointEntryHandler handler) {
        return CapabilitySubscriptionBinding.bind(capabilities, WorldPointRuntime.CAPABILITY,
            points -> points.onMembership(QUEST_POI_RADIUS, transition -> transition.entered().forEach(pointKey ->
                handler.entered(transition.playerId(), pointKey,
                    "poi-entry:" + transition.playerId() + ":" + pointKey + ":" + System.nanoTime()))));
    }

    @FunctionalInterface
    interface PointEntryHandler {
        void entered(UUID playerId, String pointKey, String causationId);
    }
}
