package com.apeyron.theatron.provider.packetevents;

import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.github.retrooper.packetevents.PacketEventsAPI;
import com.github.retrooper.packetevents.event.EventManager;
import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.event.PacketListenerCommon;
import com.github.retrooper.packetevents.event.PacketSendEvent;
import com.github.retrooper.packetevents.protocol.score.ScoreFormat;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerChatMessage;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDisplayScoreboard;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDisguisedChat;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerResetScore;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerScoreboardObjective;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSystemChatMessage;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerUpdateScore;
import net.kyori.adventure.text.Component;
import org.bukkit.plugin.Plugin;

/**
 * Canonical disposable compatibility rehearsal for the PacketEvents surfaces shared by
 * Conversation and HUD. Gradle compiles this source into each independent consumer module jar.
 */
public final class PacketEventsProviderProbe {
    private PacketEventsProviderProbe() {}

    public static ProviderProbeResult probe(PacketEventsAPI<?> api) {
        return probe(api, null);
    }

    public static ProviderProbeResult probe(PacketEventsAPI<?> api, Plugin selectedProvider) {
        if (api == null) return ProviderProbeResult.failed("PacketEvents API is not registered.");
        EventManager events = null;
        PacketListenerCommon disposable = null;
        ProviderProbeResult result;
        try {
            if (selectedProvider != null && api.getPlugin() != selectedProvider) {
                return ProviderProbeResult.failed(
                    "The selected PacketEvents plugin is not the active API implementation.");
            }
            if (!api.isLoaded()) return ProviderProbeResult.failed("PacketEvents is not loaded.");
            if (!api.isInitialized()) return ProviderProbeResult.failed("PacketEvents is not initialized.");
            if (api.isTerminated()) return ProviderProbeResult.failed("PacketEvents is terminated.");

            events = require(api.getEventManager(), "event manager");
            disposable = new PacketListenerAbstract() {};
            disposable = require(events.registerListener(disposable), "listener registration");
            require(api.getPlayerManager(), "player manager");
            requireSendPacket();

            // Constructors are side-effect free: no player, channel or provider-owned persistent
            // state is touched while both consumers' presentation families are rehearsed.
            new WrapperPlayServerSystemChatMessage(false, Component.empty());
            new WrapperPlayServerScoreboardObjective(
                "theatron_probe", WrapperPlayServerScoreboardObjective.ObjectiveMode.CREATE,
                Component.empty(), WrapperPlayServerScoreboardObjective.RenderType.INTEGER,
                ScoreFormat.blankScore());
            new WrapperPlayServerDisplayScoreboard(1, "theatron_probe");
            new WrapperPlayServerUpdateScore(
                "theatron_probe_line", WrapperPlayServerUpdateScore.Action.CREATE_OR_UPDATE_ITEM,
                "theatron_probe", 1, Component.empty(), ScoreFormat.blankScore());
            new WrapperPlayServerResetScore("theatron_probe_line", "theatron_probe");
            requireInboundWrappers();
            result = ProviderProbeResult.passed();
        } catch (RuntimeException | LinkageError failure) {
            result = failed(failure);
        } finally {
            if (disposable != null) {
                try {
                    events.unregisterListener(disposable);
                } catch (RuntimeException | LinkageError cleanupFailure) {
                    result = failed(cleanupFailure);
                }
            }
        }
        return result;
    }

    private static <T> T require(T value, String surface) {
        if (value == null) throw new IllegalStateException("PacketEvents " + surface + " is unavailable");
        return value;
    }

    private static void requireSendPacket() {
        try {
            com.github.retrooper.packetevents.manager.player.PlayerManager.class
                .getMethod("sendPacket", Object.class, PacketWrapper.class);
        } catch (ReflectiveOperationException missing) {
            throw new IllegalStateException("PacketEvents player manager cannot send packet wrappers", missing);
        }
    }

    private static void requireInboundWrappers() {
        try {
            WrapperPlayServerSystemChatMessage.class.getConstructor(PacketSendEvent.class);
            WrapperPlayServerDisguisedChat.class.getConstructor(PacketSendEvent.class);
            WrapperPlayServerChatMessage.class.getConstructor(PacketSendEvent.class);
        } catch (ReflectiveOperationException missing) {
            throw new IllegalStateException("PacketEvents chat wrappers cannot inspect sent packets", missing);
        }
    }

    private static ProviderProbeResult failed(Throwable failure) {
        Throwable cause = failure;
        while (cause.getCause() != null && cause.getCause() != cause) cause = cause.getCause();
        String message = cause.getMessage();
        return ProviderProbeResult.failed(cause.getClass().getSimpleName()
            + (message == null || message.isBlank() ? "" : ": " + message));
    }
}
