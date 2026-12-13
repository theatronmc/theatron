package com.apeyron.theatron.module.citizens;

import com.apeyron.theatron.api.gesture.NpcRenderTargetResult;
import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/** Internal Citizens read seam. Implementations are invoked only by the main-thread adapter. */
interface CitizensRenderTargetSource {
    Capture capture(String placementKey);

    record Capture(
        NpcRenderTargetResult.Status status, Optional<TargetState> target, String detail
    ) {
        public Capture {
            Objects.requireNonNull(status, "status");
            target = Objects.requireNonNull(target, "target");
            detail = detail == null ? "" : detail;
            if ((status == NpcRenderTargetResult.Status.AVAILABLE) != target.isPresent()) {
                throw new IllegalArgumentException("only AVAILABLE captures carry target state");
            }
        }

        static Capture available(TargetState target) {
            return new Capture(NpcRenderTargetResult.Status.AVAILABLE,
                Optional.of(Objects.requireNonNull(target, "target")), "");
        }

        static Capture unavailable(NpcRenderTargetResult.Status status, String detail) {
            if (status == NpcRenderTargetResult.Status.AVAILABLE) {
                throw new IllegalArgumentException("AVAILABLE requires target state");
            }
            return new Capture(status, Optional.empty(), detail);
        }
    }

    record TargetState(
        UUID npcId,
        int entityNetworkId,
        UUID entityId,
        RenderTarget.WorldIdentity world,
        RenderTarget.Transform anchor,
        RenderTarget.BodyOrientation bodyOrientation,
        RenderTarget.VisibleMetadata metadata,
        Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment,
        Optional<RenderTarget.SkinTexture> skin
    ) {
        TargetState(UUID npcId, int entityNetworkId, UUID entityId, RenderTarget.WorldIdentity world,
            RenderTarget.Transform anchor, RenderTarget.BodyOrientation bodyOrientation,
            RenderTarget.VisibleMetadata metadata, Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment) {
            this(npcId, entityNetworkId, entityId, world, anchor, bodyOrientation, metadata, equipment, Optional.empty());
        }
        public TargetState {
            Objects.requireNonNull(npcId, "npcId");
            Objects.requireNonNull(entityId, "entityId");
            Objects.requireNonNull(world, "world");
            Objects.requireNonNull(anchor, "anchor");
            Objects.requireNonNull(bodyOrientation, "bodyOrientation");
            Objects.requireNonNull(metadata, "metadata");
            equipment = Map.copyOf(Objects.requireNonNull(equipment, "equipment"));
            skin = Objects.requireNonNull(skin, "skin");
        }
    }
}
