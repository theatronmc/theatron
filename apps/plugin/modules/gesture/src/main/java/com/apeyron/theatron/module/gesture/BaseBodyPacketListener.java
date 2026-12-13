package com.apeyron.theatron.module.gesture;

import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.event.PacketSendEvent;
import com.github.retrooper.packetevents.protocol.packettype.PacketType;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityEquipment;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSetPassengers;
import java.util.Objects;
import java.util.UUID;

/**
 * PacketEvents edge of {@link BaseBodyPresentation}. It reads only connection identity and decoded packet values;
 * the masked base state it rewrites against is prepared outside callback threads.
 * Package-private; registered by {@link TargetGesturePackets}.
 */
final class BaseBodyPacketListener extends PacketListenerAbstract {
    private final BaseBodyPresentation presentation;

    BaseBodyPacketListener(BaseBodyPresentation presentation) {
        this.presentation = Objects.requireNonNull(presentation, "presentation");
    }

    @Override public void onPacketSend(PacketSendEvent event) {
        UUID viewerId = event.getUser().getUUID();
        if (event.getPacketType() == PacketType.Play.Server.ENTITY_METADATA) {
            WrapperPlayServerEntityMetadata packet = new WrapperPlayServerEntityMetadata(event);
            presentation.rewriteMetadata(viewerId, packet).ifPresent(rewritten -> {
                packet.setEntityMetadata(rewritten.getEntityMetadata());
                event.markForReEncode(true);
            });
        } else if (event.getPacketType() == PacketType.Play.Server.ENTITY_EQUIPMENT) {
            WrapperPlayServerEntityEquipment packet = new WrapperPlayServerEntityEquipment(event);
            presentation.rewriteEquipment(viewerId, packet).ifPresent(rewritten -> {
                packet.setEquipment(rewritten.getEquipment());
                event.markForReEncode(true);
            });
        } else if (event.getPacketType() == PacketType.Play.Server.SET_PASSENGERS) {
            WrapperPlayServerSetPassengers packet = new WrapperPlayServerSetPassengers(event);
            presentation.rewritePassengers(viewerId, packet).ifPresent(rewritten -> {
                packet.setPassengers(rewritten.getPassengers());
                event.markForReEncode(true);
            });
        }
    }
}
