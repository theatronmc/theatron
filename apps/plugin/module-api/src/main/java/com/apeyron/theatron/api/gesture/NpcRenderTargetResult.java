package com.apeyron.theatron.api.gesture;

import java.util.Objects;
import java.util.Optional;

/** Typed outcome of resolving one canonical NPC placement into a current render snapshot of that NPC. */
public record NpcRenderTargetResult(Status status, Optional<RenderTarget> target, String detail) {
    public NpcRenderTargetResult {
        Objects.requireNonNull(status, "status");
        target = Objects.requireNonNull(target, "target");
        if (target.isPresent() && !(target.get().subject() instanceof RenderTarget.Npc)) {
            throw new IllegalArgumentException("an NPC render target names an NPC subject");
        }
        detail = detail == null ? "" : detail;
        if ((status == Status.AVAILABLE) != target.isPresent()) {
            throw new IllegalArgumentException("only AVAILABLE results carry a target");
        }
    }

    public static NpcRenderTargetResult available(RenderTarget target) {
        return new NpcRenderTargetResult(Status.AVAILABLE,
            Optional.of(Objects.requireNonNull(target, "target")), "");
    }

    public static NpcRenderTargetResult unavailable(Status status, String detail) {
        if (status == Status.AVAILABLE) throw new IllegalArgumentException("AVAILABLE requires a target");
        return new NpcRenderTargetResult(status, Optional.empty(), detail);
    }

    public enum Status {
        AVAILABLE,
        INVALID_PLACEMENT_KEY,
        MISSING,
        UNSPAWNED,
        NON_PLAYER,
        STALE,
        PROVIDER_UNAVAILABLE
    }
}
