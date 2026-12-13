package com.apeyron.theatron.api.npc;

import com.apeyron.theatron.api.Capability;

/** Module lifecycle control for persistent navigation/combat started by gameplay effects. */
public interface NpcActivityLifecycle {
    Capability<NpcActivityLifecycle> CAPABILITY = new Capability<>("theatron:npc-activity-lifecycle", NpcActivityLifecycle.class);
    void cleanupTransientActions();
}
