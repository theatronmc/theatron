package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.PacketEventsAPI;
import com.github.retrooper.packetevents.injector.ChannelInjector;
import com.github.retrooper.packetevents.manager.player.PlayerManager;
import com.github.retrooper.packetevents.manager.protocol.ProtocolManager;
import com.github.retrooper.packetevents.manager.server.ServerManager;
import com.github.retrooper.packetevents.netty.NettyManager;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.settings.PacketEventsSettings;
import io.github.retrooper.packetevents.impl.netty.NettyManagerImpl;

/** Installs the PacketEvents version context of the lane under test for the compiled-path tests. */
final class TargetPacketFixture {
    private TargetPacketFixture() { }

    static void install() { PacketEvents.setAPI(new TestPacketEventsApi()); }

    /** The lane under test, handed in by the build from targets.json. */
    static ClientVersion protocol() { return ClientVersion.getById(Integer.getInteger("theatron.protocol")); }

    private static final class TestPacketEventsApi extends PacketEventsAPI<Object> {
        private final PacketEventsSettings settings = new PacketEventsSettings();
        private final ServerManager server = () -> protocol().toServerVersion();
        private final NettyManager netty = new NettyManagerImpl();

        @Override public PacketEventsSettings getSettings() { return settings; }
        @Override public ServerManager getServerManager() { return server; }
        @Override public boolean isLoaded() { return true; }
        @Override public void init() { }
        @Override public boolean isInitialized() { return true; }
        @Override public boolean isTerminated() { return false; }
        @Override public Object getPlugin() { return this; }
        @Override public ProtocolManager getProtocolManager() { return null; }
        @Override public PlayerManager getPlayerManager() { return null; }
        @Override public NettyManager getNettyManager() { return netty; }
        @Override public ChannelInjector getInjector() { return null; }
    }
}
