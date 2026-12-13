package com.apeyron.theatron.api.hud;

import com.apeyron.theatron.api.Capability;
import java.util.UUID;

/** Stable capability exposed by the optional Theatron HUD module. */
public interface HudProvider {
    Capability<HudProvider> CAPABILITY = new Capability<>("hud", HudProvider.class);

    Status status();
    boolean enabled(UUID playerId);
    void setEnabled(UUID playerId, boolean enabled);

    record Status(boolean ready, int huds, int layouts, int glyphs, String detail) {}
}
