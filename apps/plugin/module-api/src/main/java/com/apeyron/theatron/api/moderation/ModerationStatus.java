package com.apeyron.theatron.api.moderation;

import com.apeyron.theatron.api.Capability;
import java.util.UUID;

/** Optional read-only status consumed by Presence without owning moderation state. */
public interface ModerationStatus {
    Capability<ModerationStatus> CAPABILITY =
        new Capability<>("theatron:moderation-status", ModerationStatus.class);
    boolean isMuted(UUID playerId);
}
