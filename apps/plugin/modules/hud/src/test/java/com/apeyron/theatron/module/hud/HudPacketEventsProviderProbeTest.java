package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.provider.packetevents.PacketEventsProviderProbe;
import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.PacketEventsAPI;
import com.github.retrooper.packetevents.event.EventManager;
import com.github.retrooper.packetevents.event.PacketListenerCommon;
import com.github.retrooper.packetevents.injector.ChannelInjector;
import com.github.retrooper.packetevents.manager.player.PlayerManager;
import com.github.retrooper.packetevents.manager.protocol.ProtocolManager;
import com.github.retrooper.packetevents.manager.server.ServerManager;
import com.github.retrooper.packetevents.manager.server.ServerVersion;
import com.github.retrooper.packetevents.netty.NettyManager;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.protocol.player.User;
import com.github.retrooper.packetevents.settings.PacketEventsSettings;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class HudPacketEventsProviderProbeTest {
    @AfterEach
    void clearGlobalApi() {
        PacketEvents.setAPI(null);
    }

    @Test
    void hudFallbackProbeUsesTheSameDisposableContractAsConversation() {
        FakeApi api = new FakeApi();
        PacketEvents.setAPI(api);

        var result = PacketEventsProviderProbe.probe(api);

        assertTrue(result.usable(), result.reason());
        assertEquals(1, api.events.registrations);
        assertEquals(1, api.events.removals);
    }

    @Test
    void hudFallbackProbeRejectsTerminatedPacketEvents() {
        FakeApi api = new FakeApi();
        api.terminated = true;

        var result = PacketEventsProviderProbe.probe(api);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("terminated"));
    }

    private static final class FakeApi extends PacketEventsAPI<Object> {
        private final RecordingEventManager events = new RecordingEventManager();
        private final PacketEventsSettings settings = new PacketEventsSettings();
        private boolean initialized = true;
        private boolean terminated;

        @Override public boolean isLoaded() { return true; }
        @Override public void init() { initialized = true; }
        @Override public boolean isInitialized() { return initialized; }
        @Override public boolean isTerminated() { return terminated; }
        @Override public Object getPlugin() { return this; }
        @Override public EventManager getEventManager() { return events; }
        @Override public PacketEventsSettings getSettings() { return settings; }
        @Override public ServerManager getServerManager() { return () -> ServerVersion.V_1_21_4; }
        @Override public ProtocolManager getProtocolManager() { return null; }
        @Override public PlayerManager getPlayerManager() { return new NoopPlayerManager(); }
        @Override public NettyManager getNettyManager() { return null; }
        @Override public ChannelInjector getInjector() { return null; }
    }

    private static final class RecordingEventManager extends EventManager {
        private int registrations;
        private int removals;
        @Override public PacketListenerCommon registerListener(PacketListenerCommon listener) {
            registrations++;
            return listener;
        }
        @Override public void unregisterListener(PacketListenerCommon listener) { removals++; }
    }

    private static final class NoopPlayerManager implements PlayerManager {
        @Override public int getPing(Object player) { return 0; }
        @Override public ClientVersion getClientVersion(Object player) { return ClientVersion.V_1_21_4; }
        @Override public Object getChannel(Object player) { return null; }
        @Override public User getUser(Object player) { return null; }
    }
}
