package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.event.PacketListener;
import com.github.retrooper.packetevents.event.PacketListenerCommon;
import com.github.retrooper.packetevents.event.PacketListenerPriority;
import com.github.retrooper.packetevents.event.PacketReceiveEvent;
import com.github.retrooper.packetevents.event.PacketSendEvent;
import com.github.retrooper.packetevents.netty.buffer.ByteBufHelper;
import com.github.retrooper.packetevents.protocol.entity.data.EntityData;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import com.github.retrooper.packetevents.protocol.entity.pose.EntityPose;
import com.github.retrooper.packetevents.protocol.packettype.PacketType;
import com.github.retrooper.packetevents.util.Vector3i;
import com.github.retrooper.packetevents.wrapper.play.client.WrapperPlayClientEntityAction;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.type.Bed;
import org.bukkit.entity.Player;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * {@link BedPresentation} through PacketEvents, the only PacketEvents-aware code of Content: loaded only when the PacketEvents
 * plugin is enabled ({@link ContentBedSupport}), so Content never touches its classes otherwise.
 *
 * <p>Lying is the vanilla client's own sleeping: entity data index 6 (pose) = {@code SLEEPING} and index 14 (sleeping position) = the
 * bed cell, on the sleeper's own entity id to the sleeper (camera down, movement frozen, the "Leave Bed" screen) and to every player
 * tracking them. While {@link #SEND_BED_BLOCK} is on, those same players are also sent a client-only red bed (head part, facing the
 * head's way) at the cell, which is what the vanilla client turns the sleeper and the camera by; the real block is sent back on
 * rising. Anything the server sends later about the sleeper's pose (sneaking, sprinting, a hurt tilt) is rewritten to keep
 * {@code SLEEPING} while they lie. The client's {@code ENTITY_ACTION / LEAVE_BED} ("Leave Bed" or Esc) is handed back on the server
 * thread.
 */
final class PacketEventsBedPresentation implements BedPresentation {
    /**
     * Whether the sleeper and their viewers are sent a client-only bed block at the cell (the orientation choice of Sprint 186.1): on,
     * the camera and the body lie along the bed's head; off, the sleeper's camera lies at yaw 0 and viewers turn them by body yaw.
     */
    static final boolean SEND_BED_BLOCK = true;
    private static final int POSE = 6;
    private static final int SLEEPING_POSITION = 14;

    private record Lying(int entityId, Block cell, BlockFace headFacing) {}

    /** Read from Netty's threads by the rewrite and the "Leave Bed" watch; written on the server thread. */
    private final Map<UUID, Lying> lying = new ConcurrentHashMap<>();
    private final Map<Integer, UUID> byEntity = new ConcurrentHashMap<>();
    private final PacketListenerCommon registered;

    private PacketEventsBedPresentation(MainThread main, Consumer<UUID> leaveBed) {
        Objects.requireNonNull(main, "main");
        Objects.requireNonNull(leaveBed, "leaveBed");
        this.registered = PacketEvents.getAPI().getEventManager().registerListener(new PacketListener() {
            @Override public void onPacketReceive(PacketReceiveEvent event) {
                if (event.getPacketType() != PacketType.Play.Client.ENTITY_ACTION || lying.isEmpty()) return;
                UUID playerId = event.getUser().getUUID();
                if (playerId == null || !lying.containsKey(playerId)) return;
                if (new WrapperPlayClientEntityAction(event).getAction() != WrapperPlayClientEntityAction.Action.LEAVE_BED) return;
                main.execute(() -> leaveBed.accept(playerId));
            }

            @Override public void onPacketSend(PacketSendEvent event) {
                if (event.getPacketType() != PacketType.Play.Server.ENTITY_METADATA || byEntity.isEmpty()) return;
                // Only the entity id (the packet's first field) is read before deciding: other entities' data is never decoded.
                Object buffer = event.getByteBuf();
                int start = ByteBufHelper.readerIndex(buffer);
                int entityId = ByteBufHelper.readVarInt(buffer);
                ByteBufHelper.readerIndex(buffer, start);
                if (!byEntity.containsKey(entityId)) return;
                WrapperPlayServerEntityMetadata metadata = new WrapperPlayServerEntityMetadata(event);
                boolean rewritten = false;
                for (EntityData<?> entry : metadata.getEntityMetadata()) {
                    if (entry.getIndex() == POSE && entry.getValue() != EntityPose.SLEEPING) {
                        @SuppressWarnings("unchecked") EntityData<EntityPose> pose = (EntityData<EntityPose>) entry;
                        pose.setValue(EntityPose.SLEEPING);
                        rewritten = true;
                    }
                }
                if (rewritten) event.markForReEncode(true);
            }
        }, PacketListenerPriority.NORMAL);
    }

    /** Registers the "Leave Bed" watch and the pose rewrite; {@code leaveBed} runs on the server thread. */
    static BedPresentation create(MainThread main, Consumer<UUID> leaveBed) { return new PacketEventsBedPresentation(main, leaveBed); }

    @Override public void lie(Player sleeper, Block cell, BlockFace headFacing) {
        Lying state = new Lying(sleeper.getEntityId(), cell, headFacing);
        lying.put(sleeper.getUniqueId(), state);
        byEntity.put(state.entityId(), sleeper.getUniqueId());
        for (Player viewer : audience(sleeper)) show(viewer, state);
    }

    @Override public void show(Player viewer, Player sleeper) {
        Lying state = lying.get(sleeper.getUniqueId());
        if (state != null && viewer.isOnline()) show(viewer, state);
    }

    @Override public void rise(Player sleeper) {
        Lying state = lying.remove(sleeper.getUniqueId());
        if (state == null) return;
        byEntity.remove(state.entityId(), sleeper.getUniqueId());
        List<EntityData<?>> standing = new ArrayList<>();
        standing.add(new EntityData<>(POSE, EntityDataTypes.ENTITY_POSE, EntityPose.STANDING));
        standing.add(new EntityData<>(SLEEPING_POSITION, EntityDataTypes.OPTIONAL_BLOCK_POSITION, Optional.<Vector3i>empty()));
        for (Player viewer : audience(sleeper)) {
            if (!viewer.isOnline()) continue;
            PacketEvents.getAPI().getPlayerManager().sendPacket(viewer, new WrapperPlayServerEntityMetadata(state.entityId(), standing));
            if (SEND_BED_BLOCK) viewer.sendBlockChange(state.cell().getLocation(), state.cell().getBlockData());
        }
    }

    @Override public void close() {
        PacketEvents.getAPI().getEventManager().unregisterListener(registered);
        lying.clear();
        byEntity.clear();
    }

    private static void show(Player viewer, Lying state) {
        if (SEND_BED_BLOCK) {
            Bed bed = (Bed) Material.RED_BED.createBlockData();
            bed.setPart(Bed.Part.HEAD);
            bed.setFacing(state.headFacing());
            viewer.sendBlockChange(state.cell().getLocation(), bed);
        }
        Block cell = state.cell();
        List<EntityData<?>> sleeping = new ArrayList<>();
        sleeping.add(new EntityData<>(POSE, EntityDataTypes.ENTITY_POSE, EntityPose.SLEEPING));
        sleeping.add(new EntityData<>(SLEEPING_POSITION, EntityDataTypes.OPTIONAL_BLOCK_POSITION,
            Optional.of(new Vector3i(cell.getX(), cell.getY(), cell.getZ()))));
        PacketEvents.getAPI().getPlayerManager().sendPacket(viewer, new WrapperPlayServerEntityMetadata(state.entityId(), sleeping));
    }

    /** The sleeper and every player tracking them. */
    private static Set<Player> audience(Player sleeper) {
        Set<Player> viewers = new LinkedHashSet<>();
        viewers.add(sleeper);
        viewers.addAll(sleeper.getTrackedBy());
        return viewers;
    }
}
