package com.apeyron.theatron.module.ui;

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
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class PacketEventsProviderProbeTest {
    @AfterEach
    void clearGlobalApi() {
        PacketEvents.setAPI(null);
    }

    @Test
    void probeRehearsesListenerAndPresentationSurfacesWithoutSendingPackets() {
        FakeApi api = new FakeApi();
        PacketEvents.setAPI(api);

        var result = PacketEventsProviderProbe.probe(api);

        assertTrue(result.usable(), result.reason());
        assertEquals(1, api.events.registrations);
        assertEquals(1, api.events.removals);
        assertEquals(0, api.players.sentPackets);
    }

    @Test
    void probeRejectsAnApiThatIsOnlyPartiallyInitialized() {
        FakeApi api = new FakeApi();
        api.initialized = false;

        var result = PacketEventsProviderProbe.probe(api);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("not initialized"));
        assertEquals(0, api.events.registrations);
    }

    @Test
    void probeRejectsMissingListenerOrPresentationFacilities() {
        FakeApi missingEvents = new FakeApi();
        missingEvents.eventsAvailable = false;
        FakeApi missingPlayers = new FakeApi();
        missingPlayers.playersAvailable = false;

        var listenerResult = PacketEventsProviderProbe.probe(missingEvents);
        var presentationResult = PacketEventsProviderProbe.probe(missingPlayers);

        assertFalse(listenerResult.usable());
        assertTrue(listenerResult.reason().contains("event manager"));
        assertFalse(presentationResult.usable());
        assertTrue(presentationResult.reason().contains("player manager"));
        assertEquals(1, missingPlayers.events.removals);
    }

    @Test
    void linkageFailureIsContainedAndTheDisposableListenerIsRemoved() {
        FakeApi api = new FakeApi() {
            @Override public PlayerManager getPlayerManager() {
                throw new NoSuchMethodError("changed upstream API");
            }
        };

        var result = PacketEventsProviderProbe.probe(api);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("NoSuchMethodError"));
        assertEquals(1, api.events.removals);
    }

    @Test
    void aBrokenRegistrationResultStillAttemptsDisposableCleanup() {
        FakeApi api = new FakeApi();
        api.events.returnRegistration = false;

        var result = PacketEventsProviderProbe.probe(api);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("listener registration"));
        assertEquals(1, api.events.removals);
    }

    private static class FakeApi extends PacketEventsAPI<Object> {
        private final RecordingEventManager events = new RecordingEventManager();
        private final RecordingPlayerManager players = new RecordingPlayerManager();
        private final PacketEventsSettings settings = new PacketEventsSettings();
        private boolean loaded = true;
        private boolean initialized = true;
        private boolean terminated;
        private boolean eventsAvailable = true;
        private boolean playersAvailable = true;

        @Override public boolean isLoaded() { return loaded; }
        @Override public void init() { initialized = true; }
        @Override public boolean isInitialized() { return initialized; }
        @Override public boolean isTerminated() { return terminated; }
        @Override public Object getPlugin() { return this; }
        @Override public EventManager getEventManager() { return eventsAvailable ? events : null; }
        @Override public PacketEventsSettings getSettings() { return settings; }
        @Override public ServerManager getServerManager() { return () -> ServerVersion.V_1_21_4; }
        @Override public ProtocolManager getProtocolManager() { return null; }
        @Override public PlayerManager getPlayerManager() { return playersAvailable ? players : null; }
        @Override public NettyManager getNettyManager() { return null; }
        @Override public ChannelInjector getInjector() { return null; }
    }

    private static final class RecordingEventManager extends EventManager {
        private int registrations;
        private int removals;
        private boolean returnRegistration = true;

        @Override
        public PacketListenerCommon registerListener(PacketListenerCommon listener) {
            registrations++;
            return returnRegistration ? listener : null;
        }

        @Override
        public void unregisterListener(PacketListenerCommon listener) {
            removals++;
        }
    }

    private static final class RecordingPlayerManager implements PlayerManager {
        private int sentPackets;

        @Override public int getPing(Object player) { return 0; }
        @Override public ClientVersion getClientVersion(Object player) { return ClientVersion.V_1_21_4; }
        @Override public Object getChannel(Object player) { return null; }
        @Override public User getUser(Object player) { return null; }
        @Override public void sendPacket(Object player, PacketWrapper<?> packet) { sentPackets++; }
    }
}
