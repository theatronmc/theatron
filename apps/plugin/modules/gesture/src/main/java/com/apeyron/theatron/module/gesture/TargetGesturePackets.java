package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import java.util.List;
import java.util.UUID;
import org.bukkit.Bukkit;

final class TargetGesturePackets extends CompiledGesturePackets {
    private final BaseBodyPresentation presentation = new BaseBodyPresentation(
        (target, viewer) -> new BaseBodyPresentation.BaseEntityState(metadata(target), equipment(target), passengers(target)));
    private final BaseBodyPacketListener listener = new BaseBodyPacketListener(presentation);
    private final PacketEventsBatchSink sink = new PacketEventsBatchSink();
    TargetGesturePackets() {
        TargetIdentity.assertRuntimeMinecraftVersion(Bukkit.getMinecraftVersion());
    }
    @Override String target() { return TargetIdentity.target(); }
    @Override int nextEntityId(RenderTarget target) {
        var world = Bukkit.getWorld(target.world().id());
        if (world == null) throw new IllegalStateException("NPC world unavailable");
        return TargetEntityIds.next(world);
    }
    @Override ClientVersion protocol() { return TargetIdentity.protocol(); }
    @Override PacketListenerAbstract listener() { return listener; }
    @Override List<PacketWrapper<?>> mask(ProjectionKey key, RenderTarget target, int[] mounted) {
        return presentation.activate(key, target, mounted);
    }
    @Override List<PacketWrapper<?>> restore(ProjectionKey key) { return presentation.beginDeactivate(key).restorePackets(); }
    @Override List<PacketWrapper<?>> remask(ProjectionKey key) { return presentation.remask(key); }
    @Override void retired(ProjectionKey key) { presentation.completeDeactivate(key); }
    @Override void send(UUID viewer, List<PacketWrapper<?>> packets) {
        var protocols = PacketEvents.getAPI().getProtocolManager();
        Object channel = protocols.getChannel(viewer);
        var user = channel == null ? null : protocols.getUser(channel);
        if (user == null || user.getClientVersion() != protocol()) throw new IllegalStateException("Gesture viewer protocol unavailable");
        sink.send(new PacketEventsBatchSink.PacketBatch(viewer, packets));
    }
}
