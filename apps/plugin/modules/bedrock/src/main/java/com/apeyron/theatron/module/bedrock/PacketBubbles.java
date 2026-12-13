package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.protocol.entity.data.EntityData;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import com.github.retrooper.packetevents.protocol.entity.type.EntityTypes;
import com.github.retrooper.packetevents.util.Vector3d;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDestroyEntities;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityTeleport;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSpawnEntity;
import net.kyori.adventure.text.Component;
import org.bukkit.entity.Player;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Speech bubbles as client-only {@code text_display} entities, sent to one viewer through
 * PacketEvents. The server never has these entities, so nobody else sees them and nothing is saved.
 * The metadata indices are the display entity's (billboard 15, text 23, line width 24), the same on
 * every lane (the gesture module relies on the same layout).
 *
 * <p>Only sends, never listens: every call runs inside a module callback on the main thread, so a
 * failing send reaches the kernel's containment (the bubble tick) or the {@code ui} module's
 * fallback (a prompt that fails to open) like any other exception. Loaded only after
 * {@link #available()} answered true.
 */
final class PacketBubbles implements BubblePromptRenderer.BubbleSink {
    private static final int BILLBOARD = 15;
    private static final int TEXT = 23;
    private static final int LINE_WIDTH = 24;
    private static final byte BILLBOARD_CENTER = 3;
    /** Far above any id the server hands out, so a bubble never shadows a real entity. */
    private static final AtomicInteger NEXT_ID = new AtomicInteger(1_900_000_000);

    /** PacketEvents is running; false (never an error) when it is absent. */
    static boolean available() {
        try {
            return PacketEvents.getAPI() != null;
        } catch (LinkageError absent) {
            return false;
        }
    }

    @Override
    public int spawn(Player viewer, ConversationAnchor.Position at, Component text) {
        int id = NEXT_ID.getAndIncrement();
        send(viewer, new WrapperPlayServerSpawnEntity(id, Optional.of(UUID.randomUUID()), EntityTypes.TEXT_DISPLAY,
            new Vector3d(at.x(), at.y(), at.z()), 0f, 0f, 0f, 0, Optional.empty()));
        send(viewer, new WrapperPlayServerEntityMetadata(id, List.of(
            new EntityData<>(BILLBOARD, EntityDataTypes.BYTE, BILLBOARD_CENTER),
            new EntityData<>(TEXT, EntityDataTypes.ADV_COMPONENT, text),
            new EntityData<>(LINE_WIDTH, EntityDataTypes.INT, 200))));
        return id;
    }

    @Override
    public void text(Player viewer, int bubble, Component text) {
        send(viewer, new WrapperPlayServerEntityMetadata(bubble, List.of(
            new EntityData<>(TEXT, EntityDataTypes.ADV_COMPONENT, text))));
    }

    @Override
    public void move(Player viewer, int bubble, ConversationAnchor.Position at) {
        send(viewer, new WrapperPlayServerEntityTeleport(bubble, new Vector3d(at.x(), at.y(), at.z()), 0f, 0f, false));
    }

    @Override
    public void remove(Player viewer, int bubble) {
        send(viewer, new WrapperPlayServerDestroyEntities(bubble));
    }

    private static void send(Player viewer, PacketWrapper<?> packet) {
        PacketEvents.getAPI().getPlayerManager().sendPacket(viewer, packet);
    }
}
