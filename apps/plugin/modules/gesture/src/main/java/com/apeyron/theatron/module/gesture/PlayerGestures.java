package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureHandle;
import com.apeyron.theatron.api.gesture.GestureIds;
import com.apeyron.theatron.api.gesture.GestureProvider;
import com.apeyron.theatron.api.gesture.GestureRequest;
import com.apeyron.theatron.api.gesture.ViewPolicy;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import org.bukkit.GameMode;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerGameModeChangeEvent;

/**
 * Player Gestures (ADR-0112): a player performs a bundled clip on their own avatar, seen by the
 * players tracking them and by themselves in third person. This coordinator owns the player-facing
 * rules over the Gesture provider port: Talk is not offered, spectators are refused, a player has one
 * Player Gesture at a time and a cooldown from its last start. The runtime renders it, admits it
 * against the Player Gesture budget and ends it with the clip, on death or on quit; walking, damage,
 * riding, teleports and world changes keep it playing, as in BetterModel.
 */
final class PlayerGestures implements Listener {
    private static final String BUNDLED = "theatron:";
    private static final String UNAVAILABLE = "Gesti non disponibili al momento.";
    private static final String DISABLED = "Le emote non sono attive su questo server.";
    /** Played once, bounded like a Flow Gesture played once; a new one replaces it with a crossfade. */
    private static final GestureRequest.Playback ONCE = new GestureRequest.Playback(
        GestureRequest.Mode.ONCE, GestureRequest.Interruption.REPLACE, 0, GestureEffects.ONCE_MAXIMUM_MS);
    private final GestureProvider gestures;
    /** The publication's frozen plan decision (ADR-0116 §6); asking it counts a refusal when false. */
    private final BooleanSupplier emotesAllowed;
    private final PlayerTargets players;
    private final LongSupplier clock;
    private final long cooldownMs;
    private final Map<UUID, GestureHandle> performing = new HashMap<>();
    /** When each player's last Player Gesture started, kept only while its cooldown runs. */
    private final Map<UUID, Long> started = new HashMap<>();

    /** What the player is told; a started Gesture needs no words. */
    record Reply(boolean accepted, String message) { }

    PlayerGestures(GestureProvider gestures, BooleanSupplier emotesAllowed, PlayerTargets players, LongSupplier clock,
        long cooldownMs) {
        this.gestures = gestures;
        this.emotesAllowed = emotesAllowed;
        this.players = players;
        this.clock = clock;
        this.cooldownMs = cooldownMs;
    }

    /** The short ids a player may perform: every clip of the active set but Talk, the dialogue loop. */
    static List<String> offered(Collection<String> clipSet) {
        return clipSet.stream().filter(id -> id.startsWith(BUNDLED) && !id.equals(GestureIds.TALK))
            .map(id -> id.substring(BUNDLED.length())).sorted().toList();
    }

    /** Plays {@code clip}, a short id such as {@code floss}; {@code spectator} is the player's live game mode. */
    Reply play(UUID playerId, boolean spectator, String clip) {
        if (!emotesAllowed.getAsBoolean()) return refused(DISABLED);
        String gestureId = BUNDLED + clip;
        if (gestureId.equals(GestureIds.TALK)) return unknown(clip);
        if (spectator) return refused("Non puoi fare gesti da spettatore.");
        long now = clock.getAsLong();
        started.values().removeIf(at -> now - at >= cooldownMs);
        Long last = started.get(playerId);
        if (last != null) return refused("Aspetta ancora " + (cooldownMs - (now - last) + 999) / 1000 + " s.");
        var target = players.capture(playerId).orElse(null);
        if (target == null) return refused(UNAVAILABLE);
        var outcome = gestures.request(new GestureRequest(gestureId, target, ViewPolicy.TRACKING, Set.of(), ONCE));
        return switch (outcome.status()) {
            case STARTED -> {
                // A running Player Gesture was replaced: the runtime handed its projections over and crossfades.
                performing.values().removeIf(GestureHandle::terminal);
                performing.put(playerId, outcome.handle());
                started.put(playerId, now);
                yield new Reply(true, "");
            }
            case REFUSED_UNKNOWN_GESTURE -> unknown(clip);
            case REFUSED_CAPACITY -> refused("Troppi gesti in corso, riprova tra poco.");
            // No pack active, or a player without a Mojang skin; the runtime counts it.
            default -> refused(UNAVAILABLE);
        };
    }

    Reply stop(UUID playerId) {
        var handle = performing.remove(playerId);
        if (handle == null || handle.terminal()) return refused("Nessun gesto in corso.");
        handle.close();
        return new Reply(true, "Gesto interrotto.");
    }

    /** The one departure from BetterModel: a spectator is invisible to other players, and the avatar would reveal them. */
    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void gameMode(PlayerGameModeChangeEvent event) {
        if (event.getNewGameMode() == GameMode.SPECTATOR) stop(event.getPlayer().getUniqueId());
    }

    private static Reply unknown(String clip) { return refused("Gesto sconosciuto: " + clip + "."); }
    private static Reply refused(String message) { return new Reply(false, message); }
}
