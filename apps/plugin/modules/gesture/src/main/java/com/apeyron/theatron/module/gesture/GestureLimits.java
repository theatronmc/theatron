package com.apeyron.theatron.module.gesture;

import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.MemoryConfiguration;

/**
 * Admission limits and the emote cooldown, from the module's optional local config (ADR-0022).
 * Player Gestures have their own session and projection budget, apart from the NPC one (ADR-0112).
 */
record GestureLimits(int sessions, int projections, int playerSessions, int playerProjections, int queuedPerAudience,
    int durationMs, int emoteCooldownMs) {
    GestureLimits {
        if (sessions < 1 || sessions > 128 || projections < 1 || projections > 512
            || playerSessions < 1 || playerSessions > 128 || playerProjections < 1 || playerProjections > 512
            || queuedPerAudience < 0 || queuedPerAudience > 16 || durationMs < 100 || durationMs > 600_000
            || emoteCooldownMs < 0 || emoteCooldownMs > 600_000)
            throw new IllegalArgumentException("Gesture admission configuration exceeds safety bounds");
    }
    static GestureLimits read(ConfigurationSection config) {
        var values = config == null ? new MemoryConfiguration() : config;
        return new GestureLimits(values.getInt("max-sessions", 32), values.getInt("max-projections", 128),
            values.getInt("max-player-sessions", 8), values.getInt("max-player-projections", 64),
            values.getInt("max-queued-per-audience", 4), values.getInt("max-duration-ms", 600_000),
            values.getInt("emote-cooldown-ms", 3_000));
    }
}
