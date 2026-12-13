package com.apeyron.theatron.api.gesture;

import com.apeyron.theatron.api.Capability;
import java.util.concurrent.CompletionStage;

/** NPC-owned capability for resolving canonical placements into detached render snapshots. */
public interface NpcRenderTargetProvider {
    Capability<NpcRenderTargetProvider> CAPABILITY =
        new Capability<>("npc-render-targets", NpcRenderTargetProvider.class);

    CompletionStage<NpcRenderTargetResult> resolve(String placementKey);
}
